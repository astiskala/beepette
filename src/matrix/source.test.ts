// @vitest-environment happy-dom
import * as sdk from "matrix-js-sdk";
import type { MatrixClient, Room } from "matrix-js-sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Json } from "../beeper/formats.ts";
import { newGuard, type GuardState } from "./guard.ts";
import type { Saved } from "./saved.ts";
import { MatrixSource } from "./source.ts";
import {
    BOT,
    bridged,
    CHAT,
    FRIEND,
    ME,
    member,
    people,
    raw,
    receive,
    state,
    STRANGER,
    testClient,
    testRoom,
    text,
} from "./testing.ts";

const features = state("com.beeper.room_features", { reply: 2, reaction: 2, edit: 2, delete: 2 }, "bridge");
const chatStates = () => [...people(), bridged(), features];

let requests: { method: string; path: string; body: Json }[];
let answers: Record<string, () => Response | Promise<Response>>;
let client: MatrixClient;
let guard: GuardState;
let source: MatrixSource;

const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const sent = (part: string) => requests.filter((r) => r.path.includes(part));
const start = (saved?: Saved) => {
    source = new MatrixSource(saved, () => undefined, guard);
    source.attach(client);
    source.setStatus({ kind: "live", text: "Up to date" });
    source.setChanges("on");
};
const chat = (id = CHAT) => source.snapshot().chats.find((c) => c.id === id);
const shown = (id = CHAT) => source.page(id).messages;
const words = () => shown().map((m) => ("text" in m.body ? m.body.text : m.body.kind));
const live = (room: Room, ...events: Json[]) => receive(room, events);
const ordered = (event: Json, order: number): Json => ({ ...event, unsigned: { "com.beeper.hs.order": order } });
const roomData = (room: Room, type: string, content: Json) => {
    const events = [new sdk.MatrixEvent({ type, content, room_id: room.roomId })];
    room.addAccountData(events);
    return events;
};

beforeEach(() => {
    requests = [];
    guard = newGuard();
    let n = 0;
    answers = {
        "/send/": () => json({ event_id: `$sent${n++}` }),
        "/redact/": () => json({ event_id: `$gone${n++}` }),
        "/messages": () => json({ chunk: [], start: "s" }),
        "/members": () => json({ chunk: [] }),
    };
    client = testClient((input, init) => {
        const url = new URL(input instanceof Request ? input.url : input);
        const path = decodeURIComponent(url.pathname);
        const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Json) : {};
        requests.push({ method: init?.method ?? "GET", path, body });
        const answer = Object.entries(answers).find(([part]) => path.includes(part))?.[1];
        return Promise.resolve(answer?.() ?? json({}));
    });
});

describe("what others do", () => {
    it("shows who is typing while it lasts", async () => {
        const room = await testRoom(client, [...chatStates(), text(FRIEND, "hi")]);
        start();
        expect(source.page(CHAT).typing).toBeUndefined();
        const typing = (...user_ids: string[]) => {
            const event = new sdk.MatrixEvent({ type: "m.typing", room_id: CHAT, content: { user_ids } });
            room.getLiveTimeline().getState(sdk.EventTimeline.FORWARDS)!.setTypingEvent(event);
            client.emit(sdk.RoomMemberEvent.Typing, event, room.getMember(FRIEND)!);
        };
        typing(FRIEND);
        await vi.waitFor(() => expect(source.page(CHAT).typing).toEqual(["Dana Reyes"]));
        typing();
        await vi.waitFor(() => expect(source.page(CHAT).typing).toBeUndefined());
    });
});

describe("the chat list", () => {
    it("describes what a chat is for and when its messages go", async () => {
        const timer = (type: string, ms: number) => state("com.beeper.disappearing_timer", { type, timer: ms });
        const room = await testRoom(client, [
            ...chatStates(),
            state("m.room.topic", { topic: " Lunch on Sundays " }),
            timer("after_send", 604_800_000),
            text(FRIEND, "hi"),
        ]);
        start();
        expect(chat()).toMatchObject({ about: "Lunch on Sundays", timer: { seconds: 604_800, from: "sending" } });
        await live(room, timer("after_read", 60_000));
        start();
        expect(chat()).toMatchObject({ timer: { seconds: 60, from: "reading" } });
        await live(room, timer("", 0));
        start();
        expect(chat()).not.toHaveProperty("timer");
    });
    it("describes a chat, without the address the library adds to a shared name", async () => {
        const twin = "@whatsapp_lid-1:beeper.local";
        const service = state("io.element.functional_members", { service_members: [BOT] });
        const states = [member(ME, "Noor"), member(twin, "Noor"), member(BOT, "bot"), service, bridged(), features];
        await testRoom(client, [...states, text(ME, "note to self")]);
        start();
        expect(chat()).toMatchObject({
            name: "Noor",
            group: false,
            route: { state: "clear", accountId: "whatsapp" },
            preview: "You: note to self",
            unread: 0,
            capabilities: { reply: true, react: true },
        });
        expect(chat()?.participants.map((p) => [p.name, p.role])).toEqual([
            ["You", "self"],
            ["Noor", "person"],
            ["bot", "bridge bot"],
        ]);
        expect(source.snapshot().networks.map((x) => x.name)).toEqual(["WhatsApp"]);
    });
    it("knows a chat muted by a bridge or another app, until the mute ends", async () => {
        const room = await testRoom(client, chatStates());
        const muted = (content: Json) => {
            roomData(room, "com.beeper.mute", content);
            start();
            return chat()?.muted;
        };
        expect(muted({ muted_until: -1 })).toBe(true);
        expect(muted({ muted_until: Date.now() + 60_000 })).toBe(true);
        for (const over of [{ muted_until: Date.now() - 1 }, { muted_until: 0 }, {}, { muted_until: "x" }]) {
            expect(muted(over)).toBe(false);
        }
    });
    it("moves a chat up for a reaction, without unarchiving it", async () => {
        const mine = text(ME, "Lunch?");
        const reaction = raw("m.reaction", FRIEND, {
            "m.relates_to": { rel_type: "m.annotation", event_id: mine.event_id, key: "👍" },
        });
        const room = await testRoom(client, [...chatStates(), mine, reaction]);
        roomData(room, "com.beeper.inbox.done", { updated_ts: Number(mine.origin_server_ts) + 1 });
        start();
        expect(chat()).toMatchObject({
            preview: "Dana reacted 👍 to “Lunch?”",
            lastActivity: reaction.origin_server_ts,
            archived: true,
            unread: 0,
        });
    });
    it("shows how far the person's newest message came, and who has read it", async () => {
        const mine = text(ME, "Lunch?");
        const report = (status: string) =>
            raw("com.beeper.message_send_status", BOT, {
                status,
                "m.relates_to": { rel_type: "m.reference", event_id: mine.event_id },
            });
        const room = await testRoom(client, [...chatStates(), mine]);
        start();
        expect(chat()?.progress).toEqual({ id: mine.event_id, delivery: "accepted" });
        await live(room, report("SUCCESS"));
        const content = { [String(mine.event_id)]: { "m.read": { [FRIEND]: { ts: 1 } } } };
        const event = new sdk.MatrixEvent({ type: "m.receipt", content, room_id: CHAT });
        room.addReceipt(event);
        client.emit(sdk.RoomEvent.Receipt, event, room);
        await vi.waitFor(() =>
            expect(chat()?.progress).toEqual({ id: mine.event_id, delivery: "sent", seen: ["Dana Reyes"] }),
        );
        expect(shown().at(-1)).toMatchObject({ delivery: "sent", seen: ["Dana Reyes"] });
        await live(room, text(FRIEND, "Yes"));
        client.emit(sdk.RoomEvent.Receipt, event, room);
        await vi.waitFor(() => expect(chat()?.preview).toBe("Yes"));
        expect(chat()).not.toHaveProperty("progress");
    });
    it("leaves it out when the list says something else, or that it failed", async () => {
        const mine = text(ME, "Lunch?");
        const to = { event_id: mine.event_id };
        const reaction = raw("m.reaction", FRIEND, { "m.relates_to": { rel_type: "m.annotation", key: "👍", ...to } });
        await testRoom(client, [...chatStates(), mine, reaction]);
        const failed = raw("com.beeper.message_send_status", BOT, {
            status: "FAIL_PERMANENT",
            "m.relates_to": { rel_type: "m.reference", ...to },
        });
        await testRoom(client, [...chatStates(), mine, failed], "!failed:s");
        start();
        expect(chat()).not.toHaveProperty("progress");
        expect(chat("!failed:s")?.preview).toMatch(/^Not sent/);
        expect(chat("!failed:s")).not.toHaveProperty("progress");
    });
    it("follows a saved message that isn't loaded, and never takes back what was known", async () => {
        const room = await testRoom(client, chatStates());
        const latest = { id: "$old", at: 5, mine: true, preview: "You: hi", done: true };
        const from = (extra: Partial<Saved["latest"][string]>) => {
            start({ snapshot: source.snapshot(), latest: { [CHAT]: { ...latest, ...extra } } });
            return chat()?.progress;
        };
        start();
        expect(from({})).toBeUndefined();
        expect(from({ progress: { id: "$old", delivery: "delivered" } })).toEqual({
            id: "$old",
            delivery: "delivered",
        });
        const content = { $old: { "m.read": { [FRIEND]: { ts: 1 } } } };
        room.addReceipt(new sdk.MatrixEvent({ type: "m.receipt", content, room_id: CHAT }));
        expect(from({})).toEqual({ id: "$old", delivery: "delivered", seen: ["Dana Reyes"] });
        expect(from({ progress: null })).toBeUndefined();
        const failed = { status: "FAIL_PERMANENT", "m.relates_to": { rel_type: "m.reference", event_id: "$old" } };
        await live(room, raw("com.beeper.message_send_status", BOT, failed));
        expect(from({ progress: { id: "$old", delivery: "sent" } })).toBeUndefined();
    });
    it("counts what a muted chat holds since the last one read", async () => {
        const [a, b, c] = [text(FRIEND, "a"), text(FRIEND, "b"), text(FRIEND, "c")];
        const room = await testRoom(client, [...chatStates(), a, b, c]);
        const content = { [String(a.event_id)]: { "m.read": { [ME]: { ts: 1 } } } };
        room.addReceipt(new sdk.MatrixEvent({ type: "m.receipt", content, room_id: CHAT }));
        start();
        expect(chat()?.unread).toBe(2);
        // Read on another device. Rooms made here aren't wired to the client, so the event is passed on by hand.
        const [read] = roomData(room, "m.fully_read", { event_id: c.event_id });
        client.emit(sdk.RoomEvent.AccountData, read!, room);
        await vi.waitFor(() => expect(chat()?.unread).toBe(0));
    });
    it("looks up the newest message of a chat the first sync left empty", async () => {
        await testRoom(client, chatStates());
        answers["/messages"] = () => json({ chunk: [ordered(text(FRIEND, "from history"), 7)], start: "s" });
        start();
        expect(chat()?.lastMessage).toBeUndefined();
        await vi.waitFor(() => expect(chat()?.preview).toBe("from history"));
        expect(source.saved().latest[CHAT]).toMatchObject({ order: 7, mine: false });
        expect(chat()?.lastMessage).toMatchObject({ mine: false });
    });
    it("looks past settings changes, because the server returns them whatever is asked for", async () => {
        const room = await testRoom(client, chatStates());
        roomData(room, "com.beeper.inbox.done", { at_order: 5, updated_ts: 1 });
        const pages = [
            { chunk: [state("com.beeper.room_features", {}), member(FRIEND, "Dana")], start: "a", end: "b" },
            { chunk: [raw("m.reaction", FRIEND, {}), ordered(text(FRIEND, "further back"), 7)], start: "b", end: "c" },
        ];
        answers["/messages"] = () => json(pages.shift());
        start();
        expect(chat()?.archived).toBe(true);
        await vi.waitFor(() => expect(chat()?.preview).toBe("further back"));
        expect(chat()?.archived).toBe(false);
        expect(sent("/messages")).toHaveLength(2);
    });
    it("stops looking after a while in a chat with no message", async () => {
        await testRoom(client, chatStates());
        answers["/messages"] = () => json({ chunk: [state("com.beeper.room_features", {})], start: "a", end: "b" });
        start();
        await vi.waitFor(() => expect(Object.keys(source.saved().blank ?? {})).toEqual([CHAT]));
        expect(sent("/messages").length).toBeLessThanOrEqual(10);
        // There may be a message further back, so it isn't called empty. It isn't searched again either.
        expect(chat()?.lastMessage).toBeUndefined();
        const before = sent("/messages").length;
        start(source.saved());
        await new Promise((r) => setTimeout(r, 20));
        expect(chat()?.lastMessage).toBeUndefined();
        expect(sent("/messages")).toHaveLength(before);
    });
    it("gives a chat without messages no date, however new its room is", async () => {
        const room = await testRoom(client, [state("m.room.create", {}), ...chatStates()]);
        answers["/messages"] = () => json({ chunk: [], start: "s" });
        start();
        expect(chat()?.lastActivity).toBe(0);
        await vi.waitFor(() => expect(chat()?.lastMessage).toBe("none"));
        expect(chat()?.lastActivity).toBe(0);
        // A later settings change isn't activity either.
        await room.addLiveEvents([new sdk.MatrixEvent({ ...features, event_id: "$again" })], { addToState: true });
        start();
        expect(chat()?.lastActivity).toBe(0);
    });
    it("dates a chat that the person started by when they did, until it has a message", async () => {
        const made = state("m.room.create", {}, "", ME);
        await testRoom(client, [made, ...chatStates()]);
        start();
        expect(chat()?.lastActivity).toBe(made.origin_server_ts);
    });
    it("follows a merged chat that is unpinned on another device", async () => {
        await testRoom(client, chatStates());
        const create = state("m.room.create", { type: "com.beeper.union" });
        const union = await testRoom(client, [create, state("m.space.child", { via: ["s"] }, CHAT)], "!union:s");
        const tag = (tags: Json) => {
            const event = new sdk.MatrixEvent({ type: "m.tag", content: { tags } });
            union.addTags(event);
            client.emit(sdk.RoomEvent.Tags, event, union);
        };
        const Inbox = ["!union:s"];
        client.store.storeAccountDataEvents([
            new sdk.MatrixEvent({ type: "com.beeper.favourites_order", content: { Inbox } }),
        ]);
        start();
        tag({ "m.favourite": {} });
        await vi.waitFor(() => expect(chat()?.pinOrder).toBe(0));
        tag({});
        await vi.waitFor(() => expect(chat()?.pinOrder).toBeUndefined());
    });
    it("sets message requests and hidden servers aside", async () => {
        const from = (extra: Json) => state("m.bridge", { protocol: { id: "discordgo" }, ...extra }, "bridge");
        const server = { "com.beeper.bridge_name": "discordgo", network: { id: "*12" } };
        await testRoom(client, [from({ channel: { "com.beeper.message_request": true } })], "!request:s");
        await testRoom(client, [from(server)], "!server:s");
        await testRoom(client, chatStates());
        start();
        expect([chat("!request:s")?.aside, chat("!server:s")?.aside, chat()?.aside]).toEqual([
            "request",
            undefined,
            undefined,
        ]);
        const rules = { visibility: { "discordgo.*12": "none" } };
        const event = new sdk.MatrixEvent({ type: "com.beeper.chat_list_rules", content: rules });
        client.store.storeAccountDataEvents([event]);
        client.emit(sdk.ClientEvent.AccountData, event);
        await vi.waitFor(() => expect(chat("!server:s")?.aside).toBe("hidden"));
    });
    it("won't take a stranger's word for the chat's network", async () => {
        const claim = { bridgebot: STRANGER, protocol: { id: "whatsapp", displayname: "WhatsApp" } };
        await testRoom(client, [...people(), state("m.bridge", claim, "bridge", STRANGER), text(STRANGER, "hi")]);
        start();
        expect(chat()?.route).toEqual({ state: "unknown" });
    });
    it("keeps the saved preview until something newer is known", async () => {
        await testRoom(client, chatStates());
        const latest = { id: "$old", at: 5, mine: false, preview: "saved words", done: true };
        start({ snapshot: source.snapshot(), latest: { [CHAT]: latest } });
        expect(chat()?.preview).toBe("saved words");
        expect(sent("/messages")).toEqual([]);
    });
    it("never shows words of a message that disappeared, before or after the page was opened", async () => {
        await testRoom(client, chatStates());
        const latest = { id: "$old", at: 5, mine: false, preview: "the code is 12", done: true };
        start();
        const now = source.snapshot();
        const snapshot = { ...now, chats: now.chats.map((c) => ({ ...c, preview: latest.preview })) };
        const saved = (until: number) => ({ snapshot, latest: { [CHAT]: { ...latest, until } } });
        expect(new MatrixSource(saved(Date.now() - 1), () => undefined).snapshot().chats[0]?.preview).toBe(
            "Disappearing message",
        );
        start(saved(Date.now() - 1));
        expect(chat()?.preview).toBe("Disappearing message");
        start(saved(Date.now() + 60));
        expect(chat()?.preview).toBe("the code is 12");
        await vi.waitFor(() => expect(chat()?.preview).toBe("Disappearing message"));
    });
    it("looks again, once back online, for a newest message the connection cut off", async () => {
        await testRoom(client, chatStates());
        answers["/messages"] = () => Promise.reject(new TypeError("fetch failed"));
        start();
        await vi.waitFor(() => expect(sent("/messages")).toHaveLength(1));
        await new Promise((r) => setTimeout(r, 100));
        expect(sent("/messages")).toHaveLength(1);

        answers["/messages"] = () => json({ chunk: [text(FRIEND, "from history")], start: "s" });
        source.setStatus({ kind: "offline", text: "Offline. Trying again" });
        source.setStatus({ kind: "live", text: "Up to date" });
        await vi.waitFor(() => expect(chat()?.preview).toBe("from history"));
    });
    it("looks again when the saved preview couldn't be read or named nobody", async () => {
        await testRoom(client, chatStates());
        const old: Json = { ...text(FRIEND, "readable by now"), event_id: "$secret", origin_server_ts: 5 };
        answers["/messages"] = () => json({ chunk: [old], start: "s" });
        const latest = { id: "$secret", at: 5, mine: false, preview: "Can't be read yet" };
        start({ snapshot: source.snapshot(), latest: { [CHAT]: latest } });
        await vi.waitFor(() => expect(chat()?.preview).toBe("readable by now"));
        expect(source.saved().latest[CHAT]?.done).toBe(true);
    });
    it("shows a looked up message once its key arrives, even if the library doesn't pass that on", async () => {
        await testRoom(client, chatStates());
        const mapper = client.getEventMapper.bind(client);
        vi.spyOn(client, "getEventMapper").mockImplementation(() => mapper({ preventReEmit: true }));
        let event: sdk.MatrixEvent | undefined;
        vi.spyOn(client, "decryptEventIfNeeded").mockImplementation((e) => Promise.resolve(void (event = e)));
        const secret = raw("m.room.encrypted", FRIEND, { algorithm: "m.megolm.v1.aes-sha2" });
        answers["/messages"] = () => json({ chunk: [secret], start: "s" });
        start();
        await vi.waitFor(() => expect(chat()?.preview).toBe("Can't be read yet"));
        const clearEvent = { type: "m.room.message", content: { msgtype: "m.text", body: "at last" } };
        await event?.attemptDecryption({ decryptEvent: () => Promise.resolve({ clearEvent }) } as never);
        await vi.waitFor(() => expect(chat()?.preview).toBe("at last"));
    });
    it("drops a saved preview whose message is gone from the server", async () => {
        await testRoom(client, chatStates());
        const chunk = [{ ...text(FRIEND, "still here"), origin_server_ts: 5 }];
        answers["/messages"] = () => json({ chunk, start: "s" });
        const latest = { id: "$gone", at: 9, mine: false, preview: "Can't be read yet" };
        start({ snapshot: source.snapshot(), latest: { [CHAT]: latest } });
        await vi.waitFor(() => expect(chat()?.preview).toBe("still here"));
    });
    it("names the sender of a message it looked up in a group", async () => {
        const room = await testRoom(client, [
            member(ME, "Noor"),
            state(
                "m.bridge",
                { bridgebot: BOT, protocol: { id: "whatsapp" }, "com.beeper.room_type.v2": "group_dm" },
                "bridge",
            ),
        ]);
        expect(room.getMember(FRIEND)).toBeNull();
        const chunk = [text(FRIEND, "hi all")];
        answers["/messages"] = () => json({ chunk, start: "s", state: [member(FRIEND, "Dana Lee")] });
        start();
        await vi.waitFor(() => expect(chat()?.preview).toBe("Dana: hi all"));
        expect(source.saved().latest[CHAT]?.done).toBe(true);
    });
    it("doesn't settle for a preview it can't read", async () => {
        await testRoom(client, chatStates());
        const secret = raw("m.room.encrypted", FRIEND, { algorithm: "m.megolm.v1.aes-sha2" });
        answers["/messages"] = () => json({ chunk: [secret], start: "s" });
        start();
        await vi.waitFor(() => expect(chat()?.preview).toBe("Can't be read yet"));
        expect(source.saved().latest[CHAT]?.done).toBe(false);
    });
    it("still shows the other chats when one can't be read", async () => {
        const broken = await testRoom(client, chatStates(), "!broken:s");
        await testRoom(client, [...chatStates(), text(FRIEND, "hello")]);
        vi.spyOn(broken, "getJoinedMembers").mockImplementation(() => {
            throw new Error("malformed");
        });
        start();
        await vi.waitFor(() => expect(chat()?.preview).toBe("hello"));
    });
    it("remembers that a chat holds no message, until something new happens in it", async () => {
        const room = await testRoom(client, chatStates());
        answers["/messages"] = () => json({ chunk: [], start: "s" });
        start();
        await vi.waitFor(() => expect(Object.keys(source.saved().blank ?? {})).toEqual([CHAT]));
        await vi.waitFor(() => expect(chat()?.lastMessage).toBe("none"));
        const saved = source.saved();
        const before = sent("/messages").length;
        start(saved);
        await new Promise((r) => setTimeout(r, 20));
        expect(sent("/messages")).toHaveLength(before);

        await room.addLiveEvents([new sdk.MatrixEvent({ ...text(FRIEND, "x"), type: "m.other", event_id: "$new" })], {
            addToState: false,
        });
        start(saved);
        // It may have a message now, so it can't be called empty until that was looked up.
        expect(chat()?.lastMessage).toBeUndefined();
        await vi.waitFor(() => expect(chat()?.lastMessage).toBe("none"));
        expect(sent("/messages")).toHaveLength(before + 1);
    });
    it("asks again after a lookup that failed", async () => {
        await testRoom(client, chatStates());
        answers["/messages"] = () => json({ errcode: "M_UNKNOWN" }, 500);
        start();
        await vi.waitFor(() => expect(sent("/messages")).toHaveLength(1));
        await new Promise((r) => setTimeout(r, 20));
        expect(source.saved().blank).toEqual({});
        expect(chat()?.lastMessage).toBeUndefined();
    });
    it("drops a chat the person leaves", async () => {
        const room = await testRoom(client, [...chatStates(), text(FRIEND, "hi")]);
        start();
        room.updateMyMembership("leave");
        client.emit(sdk.RoomEvent.MyMembership, room, "leave", "join");
        await vi.waitFor(() => expect(chat()).toBeUndefined());
    });
});

describe("sending", () => {
    it("shows the message at once, sends it once, and keeps it after the server has it", async () => {
        await testRoom(client, [...chatStates(), text(FRIEND, "hi")]);
        start();
        source.send(CHAT, { text: "hello" });
        await vi.waitFor(() => expect(words()).toEqual(["hi", "hello"]));
        await vi.waitFor(() => expect(shown().at(-1)?.delivery).toBe("accepted"));
        expect(sent("/send/")).toHaveLength(1);
        expect(words()).toEqual(["hi", "hello"]);
    });
    it("won't write to a chat without a clear network", async () => {
        await testRoom(client, [...people(), text(FRIEND, "hi")]);
        start();
        expect(() => source.send(CHAT, { text: "x" })).toThrow(/no network/);
        expect(() => source.send("!gone", { text: "x" })).toThrow("This chat is gone.");
        expect(sent("/send/")).toEqual([]);
    });
    it("stops a waiting message if the chat's network changes before it leaves", async () => {
        const room = await testRoom(client, [...chatStates(), text(FRIEND, "hi")]);
        start();
        source.setStatus({ kind: "offline", text: "Offline" });
        source.send(CHAT, { text: "for WhatsApp" });
        await live(room, state("m.bridge", { bridgebot: BOT, protocol: { id: "signal" } }, "other"));
        client.emit(sdk.RoomStateEvent.Events, new sdk.MatrixEvent(), { roomId: CHAT } as never, null);
        await vi.waitFor(() => expect(chat()?.route.state).toBe("conflict"));
        source.setStatus({ kind: "live", text: "Up to date" });
        await vi.waitFor(() =>
            expect(shown().at(-1)).toMatchObject({
                problem: expect.stringMatching(/network or account changed/) as string,
            }),
        );
        expect(sent("/send/")).toEqual([]);
    });
    it("holds messages while offline or while the browser is not verified", async () => {
        await testRoom(client, [...chatStates(), text(FRIEND, "hi")]);
        start();
        source.setChanges("unverified");
        expect(guard.changes).toBe(false);
        source.send(CHAT, { text: "x" });
        await vi.waitFor(() => expect(shown().at(-1)?.problem).toMatch(/verified/));
        await vi.waitFor(() => expect(chat()?.preview).toBe("Not sent: x"));
        expect(sent("/send/")).toEqual([]);
        const id = shown().at(-1)?.queuedId ?? "";
        source.setChanges("on");
        source.retry(CHAT, id);
        await vi.waitFor(() => expect(sent("/send/")).toHaveLength(1));
    });
    it("lets the person drop a refused message", async () => {
        await testRoom(client, [...chatStates(), text(FRIEND, "hi")]);
        start();
        answers["/send/"] = () => json({ errcode: "M_FORBIDDEN" }, 403);
        source.send(CHAT, { text: "no" });
        await vi.waitFor(() => expect(shown().at(-1)?.delivery).toBe("failed"));
        source.discard(CHAT, shown().at(-1)?.queuedId ?? "");
        await vi.waitFor(() => expect(words()).toEqual(["hi"]));
    });
    it("hands back a queued file, and says when it is gone", async () => {
        await testRoom(client, [...chatStates(), text(FRIEND, "hi")]);
        start();
        source.setStatus({ kind: "offline", text: "Offline" });
        const info = { kind: "file", name: "a.txt", mime: "text/plain" } as const;
        source.send(CHAT, { text: "", file: { info, data: new Blob(["file"]) } });
        await vi.waitFor(() => expect(shown()).toHaveLength(2));
        const m = shown().at(-1)!;
        await expect(source.load(m, "file")).rejects.toThrow("no longer here");
        await expect(source.load({ ...m, id: "$x", queuedId: undefined } as never, "file")).rejects.toThrow(
            "connecting",
        );
    });
});

describe("reactions and deleting", () => {
    it("adds a reaction once and takes back only the person's own", async () => {
        const hi = text(FRIEND, "hi");
        const theirs = raw("m.reaction", FRIEND, {
            "m.relates_to": { rel_type: "m.annotation", event_id: hi.event_id, key: "👍" },
        });
        await testRoom(client, [...chatStates(), hi, theirs]);
        start();
        const id = String(hi.event_id);
        await source.react(CHAT, id, "👍", false);
        expect(sent("/redact/")).toEqual([]);
        // It ends once the network answers, which it doesn't here.
        void source.react(CHAT, id, "👍", true);
        await vi.waitFor(() => expect(sent("/send/m.reaction")).toHaveLength(1));
        await new Promise((r) => setTimeout(r, 20));
        await source.react(CHAT, id, "👍", true);
        expect(sent("/send/m.reaction")).toHaveLength(1);
        await source.react(CHAT, id, "👍", false);
        expect(sent("/redact/").map((r) => r.path.includes("$sent0"))).toEqual([true]);
    });
    it("deletes only the person's own messages, and explains a refusal", async () => {
        const [mine, theirs] = [text(ME, "mine"), text(FRIEND, "theirs")];
        await testRoom(client, [...chatStates(), mine, theirs]);
        start();
        await expect(source.remove(CHAT, String(theirs.event_id))).rejects.toThrow("your own messages");
        await expect(source.remove(CHAT, "$unknown")).rejects.toThrow("your own messages");
        expect(sent("/redact/")).toEqual([]);
        answers["/redact/"] = () => json({ errcode: "M_FORBIDDEN" }, 403);
        await expect(source.remove(CHAT, String(mine.event_id))).rejects.toThrow("Beeper didn't allow it.");
        expect(words()).toEqual(["mine", "theirs"]);
        source.setChanges("unverified");
        await expect(source.remove(CHAT, String(mine.event_id))).rejects.toThrow("Verify this browser");
    });
});

describe("polls", () => {
    const polls = state("com.beeper.room_features", { poll: 2 }, "bridge");
    const poll = raw("org.matrix.msc3381.poll.start", FRIEND, {
        "org.matrix.msc3381.poll.start": {
            max_selections: 1,
            question: { "org.matrix.msc1767.text": "Which day?" },
            answers: [{ id: "a", "org.matrix.msc1767.text": "Friday" }],
        },
    });
    const id = String(poll.event_id);
    it("counts the person's vote, and refuses one the network doesn't take", async () => {
        await testRoom(client, [...people(), bridged(), polls, poll]);
        start();
        await source.vote(CHAT, id, ["a"]);
        expect(sent("/send/org.matrix.msc3381.poll.response")).toHaveLength(1);
        await vi.waitFor(() => expect(shown()).toMatchObject([{ body: { voters: 1, options: [{ mine: true }] } }]));
        await expect(source.vote(CHAT, id, ["elsewhere"])).rejects.toThrow("answer");
    });
    it("aren't sent or voted in where the network has none", async () => {
        await testRoom(client, [...chatStates(), poll]);
        start();
        await expect(source.vote(CHAT, id, ["a"])).rejects.toThrow("doesn't allow");
        source.send(CHAT, { text: "Which day?", poll: { options: ["Friday", "Saturday"], most: 1 } });
        await vi.waitFor(() => expect(shown().at(-1)).toMatchObject({ delivery: "failed", body: { kind: "poll" } }));
        expect(sent("/send/")).toEqual([]);
    });
});

describe("changing a chat", () => {
    it("shows a change at once and puts it back if it fails", async () => {
        await testRoom(client, [...chatStates(), ordered(text(FRIEND, "hi"), 3)]);
        start();
        let fail: () => void = () => undefined;
        answers.inbox_state = () => new Promise((r) => (fail = () => r(json({ errcode: "M_FORBIDDEN" }, 403))));
        const change = source.organise(CHAT, { archived: true });
        await vi.waitFor(() => expect(chat()?.archived).toBe(true));
        expect(sent("inbox_state")[0]?.body).toEqual({ done: { at_order: 3 } });
        fail();
        await expect(change).rejects.toThrow("Beeper didn't allow it.");
        await vi.waitFor(() => expect(chat()?.archived).toBe(false));
    });
    it("puts back only the change that failed, when several were made", async () => {
        await testRoom(client, [...chatStates(), ordered(text(FRIEND, "hi"), 3)]);
        start();
        answers.inbox_state = () => json({ errcode: "M_FORBIDDEN" }, 403);
        const archiving = source.organise(CHAT, { archived: true });
        const muting = source.organise(CHAT, { muted: true });
        await expect(archiving).rejects.toThrow("Beeper didn't allow it.");
        await muting;
        await vi.waitFor(() => expect(chat()).toMatchObject({ archived: false, muted: true }));
    });
    it("ends a change early when something new arrives", async () => {
        const room = await testRoom(client, [...chatStates(), ordered(text(FRIEND, "hi"), 3)]);
        start();
        await source.organise(CHAT, { archived: true, pinned: true });
        await vi.waitFor(() =>
            expect(chat()).toMatchObject({ archived: true, pinOrder: expect.any(Number) as number }),
        );
        const next = ordered(text(FRIEND, "new"), 9);
        await live(room, next);
        client.emit(sdk.RoomEvent.Timeline, {} as never, room, undefined, false, {} as never);
        await vi.waitFor(() => expect(chat()).toMatchObject({ archived: false, preview: "new" }));
        expect(chat()).not.toHaveProperty("pinOrder");
    });
    it("marks as read up to the newest message", async () => {
        const last = text(FRIEND, "hi");
        const room = await testRoom(client, [...chatStates(), last]);
        room.setUnreadNotificationCount(sdk.NotificationCountType.Total, 4);
        start();
        expect(chat()?.unread).toBe(4);
        await source.organise(CHAT, { markedUnread: false });
        expect(sent("inbox_state")[0]?.body).toEqual({
            marked_unread: false,
            read_markers: { "m.fully_read": last.event_id, "m.read": last.event_id },
        });
        await vi.waitFor(() => expect(chat()?.unread).toBe(0));
    });
    it("changes nothing while the browser is not verified", async () => {
        await testRoom(client, [...chatStates(), text(FRIEND, "hi")]);
        start();
        source.setChanges("unverified");
        requests = [];
        await expect(source.organise(CHAT, { archived: true })).rejects.toThrow("Verify this browser");
        expect(requests).toEqual([]);
    });
});

describe("older messages", () => {
    it("loads them, and says when that failed", async () => {
        const room = await testRoom(client, [...chatStates(), text(FRIEND, "newer")]);
        start();
        room.getLiveTimeline().setPaginationToken("back", sdk.EventTimeline.BACKWARDS);
        answers["/messages"] = () => json({ errcode: "M_UNKNOWN" }, 500);
        await source.loadOlder(CHAT);
        expect(source.page(CHAT)).toMatchObject({ hasOlder: true, loading: false, failed: true });
        expect(source.page("!none")).toMatchObject({ messages: [], hasOlder: false });
    });
    it("skips nothing when the chat starts afresh, after a long gap, while they load", async () => {
        const room = await testRoom(client, [...chatStates(), text(FRIEND, "before the gap")]);
        start();
        room.getLiveTimeline().setPaginationToken("old", sdk.EventTimeline.BACKWARDS);
        const pages = [
            { chunk: [text(FRIEND, "long ago")], start: "old", end: "older" },
            { chunk: [text(FRIEND, "in the gap")], start: "gap", end: "rest" },
        ];
        let answer: () => void = () => undefined;
        answers["/messages"] = () => {
            const page = json(pages.shift());
            return pages.length ? new Promise((resolve) => (answer = () => resolve(page))) : page;
        };
        const loading = source.loadOlder(CHAT);
        await vi.waitFor(() => expect(sent("/messages")).toHaveLength(1));
        room.resetLiveTimeline("gap", null);
        await live(room, text(FRIEND, "after the gap"));
        answer();
        await loading;
        expect(words()).toEqual(["in the gap", "after the gap"]);
        expect(room.getLiveTimeline().getPaginationToken(sdk.EventTimeline.BACKWARDS)).toBe("rest");
        expect(source.page(CHAT)).toMatchObject({ hasOlder: true, loading: false });
        expect(source.page(CHAT).failed).toBeFalsy();
    });
});

describe("merged chats", () => {
    const [A, B, C, UNION, NEW] = ["!a:s", "!b:s", "!c:s", "!union:s", "!new:s"];
    const via = { via: ["beeper.com"] };
    const mine = (type: string, content: Json, key = "") => state(type, content, key, ME);
    const unionState = (...ids: string[]) => [
        mine("m.room.create", { type: "com.beeper.union", "com.beeper.union": true, room_version: "9" }),
        mine("m.room.member", { membership: "join" }, ME),
        mine("m.room.power_levels", { users: { [ME]: 100 } }),
        mine("m.room.name", { name: "Dana" }),
        mine("com.beeper.derive_dm_sender_names", { enabled: true }),
        ...ids.map((id) => mine("m.space.child", { ...via, later: "kept" }, id)),
    ];
    /** What the server holds about the merged chat. */
    let held: Json[];
    const allow = (limit: number) => {
        const content = { features: { "*": { "max-merge-chats": limit } } };
        client.store.storeAccountDataEvents([new sdk.MatrixEvent({ type: "com.beeper.feature_flags", content })]);
    };
    const tell = (room: Room) => {
        const known = room.getLiveTimeline().getState(sdk.EventTimeline.FORWARDS)!;
        client.emit(sdk.RoomStateEvent.Events, known.getStateEvents("m.space.child")[0]!, known, null);
    };
    const members = (id = UNION) => source.snapshot().merged.find((m) => m.id === id)?.chatIds;
    const writes = () => requests.filter((r) => r.method !== "GET");

    beforeEach(async () => {
        allow(-1);
        for (const id of [A, B, C]) await testRoom(client, [...chatStates(), text(FRIEND, `in ${id}`)], id);
        answers["/createRoom"] = () => {
            const body = requests.at(-1)?.body as { initial_state: Json[]; creation_content: Json };
            const made = body.initial_state.map((e) => mine(String(e.type), e.content as Json, String(e.state_key)));
            void testRoom(client, [mine("m.room.create", body.creation_content), ...made], NEW).then(tell);
            return json({ room_id: NEW });
        };
    });
    const withUnion = async (...ids: string[]) => {
        held = unionState(...ids);
        const room = await testRoom(client, held, UNION);
        answers["/m.space.child/"] = () => {
            const { path, body } = requests.at(-1)!;
            const key = path.split("/").at(-1)!;
            const next = mine("m.space.child", body, key);
            held = [...held.filter((e) => e.state_key !== key), next];
            void receive(room, [next]).then(() => tell(room));
            return json({ event_id: "$child" });
        };
        answers[`/rooms/${UNION}/state`] = () => json(held);
        return room;
    };

    it("makes one from the chosen chats, and is done once it can be shown", async () => {
        start();
        expect(await source.merge("Dana", [A, B])).toBe(NEW);
        expect(source.snapshot().merged).toEqual([{ id: NEW, name: "Dana", chatIds: [A, B] }]);
        expect(writes().map((r) => [r.method, r.path.replace(/^.*v3/, "")])).toEqual([["POST", "/createRoom"]]);
        expect(writes()[0]?.body).toMatchObject({
            initial_state: [
                { type: "m.room.name", content: { name: "Dana" } },
                { type: "m.space.child", state_key: A, content: via },
                { type: "m.space.child", state_key: B, content: via },
            ],
        });
        expect(guard.merging.size).toBe(0);
    });
    it("doesn't claim a merge failed when the request took too long", async () => {
        answers["/createRoom"] = () => Promise.reject(new DOMException("too long", "AbortError"));
        start();
        await expect(source.merge("", [A, B])).rejects.toThrow(/may have been made/);
    });
    it("turns down chats that can't be merged, before anything leaves", async () => {
        await withUnion(A, B);
        await testRoom(client, people(), "!nowhere:s");
        start();
        const why = async (...ids: string[]) => source.merge("", ids).catch((e: unknown) => (e as Error).message);
        expect(await why(C)).toMatch(/at least two/);
        expect(await why(C, C)).toMatch(/at least two/);
        expect(await why(C, A)).toMatch(/already in a merged chat/);
        expect(await why(C, "!nowhere:s")).toMatch(/can't be merged/);
        expect(await why(C, "!missing:s")).toMatch(/can't be merged/);
        expect(writes()).toEqual([]);
    });
    it("respects the number the plan allows", async () => {
        await withUnion(A, B);
        await testRoom(client, chatStates(), "!d:s");
        allow(1);
        start();
        expect(source.snapshot().maxMerged).toBe(1);
        await expect(source.merge("", [C, "!d:s"])).rejects.toThrow("Your Beeper plan allows one merged chat.");
        expect(writes()).toEqual([]);
    });
    it("doesn't claim a merge failed when the answer was lost", async () => {
        answers["/createRoom"] = () => Promise.reject(new TypeError("offline"));
        start();
        await expect(source.merge("", [A, B])).rejects.toThrow(/may have been made/);
        expect(guard.merging.size).toBe(0);
    });
    it("adds a chat, and can put it back as it was", async () => {
        await withUnion(A, B);
        start();
        const undo = await source.regroup(UNION, C, true);
        expect(members()).toEqual([A, B, C]);
        await undo();
        expect(members()).toEqual([A, B]);
        expect(writes().map((r) => [r.path.split("/").at(-1), r.body])).toEqual([
            [C, via],
            [C, {}],
        ]);
    });
    it("takes a chat out without losing what else was recorded, and can put it back", async () => {
        await withUnion(A, B, C);
        start();
        const undo = await source.regroup(UNION, C, false);
        expect(members()).toEqual([A, B]);
        await undo();
        expect(writes().map((r) => r.body)).toEqual([{ later: "kept" }, { ...via, later: "kept" }]);
    });
    it("won't undo into a merged chat that is too small, after another change elsewhere", async () => {
        await withUnion(A, B);
        start();
        const undo = await source.regroup(UNION, C, true);
        held = [...held.filter((e) => e.state_key !== A), mine("m.space.child", {}, A)];
        await expect(undo()).rejects.toThrow("at least two chats");
        expect(writes()).toHaveLength(1);
    });
    it("won't undo over a change made elsewhere since", async () => {
        await withUnion(A, B, C);
        start();
        const undo = await source.regroup(UNION, C, false);
        held = [...held.filter((e) => e.state_key !== C), mine("m.space.child", { other: 1 }, C)];
        await expect(undo()).rejects.toThrow("changed in the meantime");
        expect(writes()).toHaveLength(1);
    });
    it("goes by what the server holds now, and leaves an unfamiliar form alone", async () => {
        await withUnion(A, B, C);
        start();
        held = [...held, mine("m.space.child", { via: "beeper.com" }, "!odd:s")];
        for (const change of [() => source.regroup(UNION, C, false), () => source.split(UNION)]) {
            await expect(change()).rejects.toThrow("Beepette doesn't know");
        }
        expect(writes()).toEqual([]);
    });
    it("keeps at least two chats together", async () => {
        await withUnion(A, B);
        start();
        await expect(source.regroup(UNION, B, false)).rejects.toThrow("at least two");
        expect(writes()).toEqual([]);
    });
    it("splits by leaving the merged chat only, and can bring it back with its settings", async () => {
        const room = await withUnion(A, B);
        const tags = new sdk.MatrixEvent({ type: "m.tag", content: { tags: { "m.favourite": { order: 0.5 } } } });
        room.addTags(tags);
        answers["/tags/m.favourite"] = () => {
            const made = client.getRoom(NEW);
            made?.addTags(tags);
            if (made) client.emit(sdk.RoomEvent.Tags, tags, made);
            return json({});
        };
        start();
        const undo = await source.split(UNION);
        expect(source.snapshot().merged).toEqual([]);
        expect(
            source
                .snapshot()
                .chats.map((c) => c.id)
                .sort(),
        ).toEqual([A, B, C]);
        expect(writes().map((r) => r.path.replace(/^.*v3/, ""))).toEqual([
            `/rooms/${UNION}/leave`,
            `/rooms/${UNION}/forget`,
        ]);
        expect(await undo()).toBe(NEW);
        const made = sent("/createRoom")[0]?.body.initial_state as Json[];
        expect(made.map((e) => e.type)).toEqual([
            "m.room.name",
            "com.beeper.derive_dm_sender_names",
            "m.space.child",
            "m.space.child",
        ]);
        expect(made[2]?.content).toEqual({ ...via, later: "kept" });
        expect(sent("/tags/m.favourite")[0]).toMatchObject({ method: "PUT", body: { order: 0.5 } });
    });
    it("never leaves an ordinary chat", async () => {
        start();
        answers[`/rooms/${A}/state`] = () => json(chatStates());
        await expect(source.split(A)).rejects.toThrow();
        expect(writes()).toEqual([]);
    });
    it("marks an unfamiliar one, so nothing is offered for it", async () => {
        await testRoom(
            client,
            [state("m.room.create", { type: "com.beeper.union" }), ...unionState(A, B).slice(1)],
            UNION,
        );
        start();
        expect(source.snapshot().merged[0]).toMatchObject({ id: UNION, fixed: true });
    });
    it("needs a verified browser", async () => {
        await withUnion(A, B);
        start();
        source.setChanges("unverified");
        for (const ask of [
            () => source.merge("", [A, B]),
            () => source.regroup(UNION, C, true),
            () => source.split(UNION),
        ]) {
            await expect(ask()).rejects.toThrow("Verify this browser");
        }
    });
});

/** As the client passes it on, which a room made for a test doesn't do by itself. */
const arrives = async (room: Room, ...events: Json[]) => {
    await live(room, ...events);
    client.emit(sdk.RoomEvent.Name, room);
};
/** Locked for good, as the library leaves an event whose key never came. */
const lock = async (e: Json) => {
    const event = new sdk.MatrixEvent({ ...e, room_id: CHAT });
    const crypto = { decryptEvent: () => Promise.reject(new Error("no key")) };
    await event.attemptDecryption(crypto as unknown as Parameters<typeof event.attemptDecryption>[0]);
    return event;
};
const locked = (sender: string, more: Json = {}) =>
    raw("m.room.encrypted", sender, { algorithm: "m.megolm.v1.aes-sha2", ciphertext: "x", ...more });

describe("messages that are still locked", () => {
    it("are unlocked when their chat is on screen", async () => {
        await testRoom(client, [...chatStates(), locked(FRIEND), locked(FRIEND), text(FRIEND, "newest")]);
        start();
        const unlock = vi.spyOn(client, "decryptEventIfNeeded").mockResolvedValue();
        shown();
        expect(unlock).toHaveBeenCalledTimes(2);
    });
    it("say so on the message they would change", async () => {
        const [a, b] = [text(FRIEND, "at six"), text(FRIEND, "other")];
        const room = await testRoom(client, [...chatStates(), a, b]);
        const changes = (of: Json) => ({ "m.relates_to": { rel_type: "m.replace", event_id: of.event_id } });
        // Only the author can change a message.
        const events = await Promise.all([lock(locked(FRIEND, changes(a))), lock(locked(STRANGER, changes(b)))]);
        await room.addLiveEvents(events, { addToState: false });
        start();
        expect(shown().map((m) => m.outdated)).toEqual([true, undefined]);
        expect(words()).toEqual(["at six", "other"]);
    });
});

describe("content that is gone", () => {
    const remembers = (more: Partial<Saved["latest"][string]> = {}): Saved => ({
        snapshot: source.saved().snapshot,
        latest: { [CHAT]: { id: "$old", at: 5_000_000, mine: false, preview: "a secret", done: true, ...more } },
    });
    const removal = (of: string) => raw("m.room.redaction", FRIEND, { redacts: of }, { redacts: of });
    it("leaves the chat list when a message that isn't loaded is deleted", async () => {
        const room = await testRoom(client, chatStates());
        start();
        start(remembers());
        expect(chat()?.preview).toBe("a secret");
        await arrives(room, removal("$old"));
        await vi.waitFor(() => expect(chat()?.preview).not.toMatch(/secret/));
        expect(JSON.stringify(source.saved())).not.toMatch(/secret/);
    });
    it.each([
        ["already without its words", ME, true],
        ["still with its words", ME, false],
        ["of someone else", FRIEND, true],
    ])("is looked up once when it was the newest, %s", async (_, by, emptied) => {
        const room = await testRoom(client, chatStates());
        const old = { ...text(by, "a secret"), event_id: "$old", origin_server_ts: 5_000_000 };
        const because = { unsigned: { redacted_because: removal("$old") } };
        const kept = emptied ? { ...old, content: {}, ...because } : old;
        answers["/messages"] = () => json({ chunk: [removal("$old"), kept], start: "s" });
        start();
        await vi.waitFor(() => expect(source.saved().latest[CHAT]?.id).toBe("$old"));
        start(remembers());
        expect(chat()?.preview).toBe("a secret");
        const before = sent("/messages").length;
        await arrives(room, removal("$old"));
        await vi.waitFor(() => expect(chat()?.preview).toMatch(/Message deleted$/));
        await new Promise((r) => setTimeout(r, 200));
        expect(sent("/messages")).toHaveLength(before + 1);
        expect(chat()?.preview).toMatch(/Message deleted$/);
        expect(JSON.stringify(source.saved())).not.toMatch(/secret/);
    });
    it("is told to whoever holds a copy, such as a reply being written", async () => {
        const room = await testRoom(client, [...chatStates(), text(FRIEND, "hi")]);
        start();
        await arrives(room, removal("$old"));
        await vi.waitFor(() => expect(source.page(CHAT).gone).toEqual(["$old"]));
    });
    it("leaves a message waiting to be sent that quotes it", async () => {
        const room = await testRoom(client, [...chatStates(), text(FRIEND, "hi")]);
        start();
        const replyTo = { id: "$old", senderName: "Dana", text: "a secret" };
        source.outbox.restore([
            { id: "q", chatId: CHAT, accountId: "whatsapp", text: "x", at: 1, replyTo, state: "failed" },
        ]);
        await arrives(room, removal("$old"));
        await vi.waitFor(() => expect(shown().at(-1)?.replyTo?.text).toBe("Message deleted"));
    });
    it("isn't kept in the saved chat list once a disappearing message's time is up", async () => {
        const timer = (ms: number) => ({ "com.beeper.disappearing_timer": { type: "after_send", timer: ms } });
        const room = await testRoom(client, [...chatStates(), text(FRIEND, "a secret", timer(1000))]);
        start();
        expect(JSON.stringify(source.saved())).not.toMatch(/secret/);
        await arrives(room, { ...text(FRIEND, "stays a bit", timer(400)), origin_server_ts: Date.now() });
        await vi.waitFor(() => expect(chat()?.preview).toBe("stays a bit"));
        expect(JSON.stringify(source.saved())).toMatch(/stays a bit/);
        await vi.waitFor(() =>
            expect([chat()?.preview, words()]).toEqual(["Message disappeared", ["deleted", "deleted"]]),
        );
    });
});

describe("a long chat", () => {
    it("looks for the last message read once, not for every message", async () => {
        const all = Array.from({ length: 300 }, (_, i) => text(FRIEND, `m${i}`));
        const room = await testRoom(client, [...chatStates(), ...all]);
        const asked = vi.spyOn(room, "hasUserReadEvent");
        start();
        expect(chat()).toBeDefined();
        expect(asked.mock.calls.length).toBeLessThan(5);
    });
    it("keeps every message that didn't change as it is", async () => {
        const room = await testRoom(client, [...chatStates(), text(FRIEND, "one"), text(FRIEND, "two")]);
        start();
        const before = source.page(CHAT).messages;
        await arrives(room, text(FRIEND, "three"));
        await vi.waitFor(() => expect(source.page(CHAT).messages).toHaveLength(3));
        const now = source.page(CHAT).messages;
        expect([now[0] === before[0], now[1] === before[1]]).toEqual([true, true]);
    });
});

describe("the newest message", () => {
    it("is the last one in the chat, even when its sender's clock is behind", async () => {
        const room = await testRoom(client, [...chatStates(), text(FRIEND, "first")]);
        start();
        await arrives(room, { ...text(FRIEND, "second"), origin_server_ts: 5 });
        await vi.waitFor(() => expect(chat()?.preview).toBe("second"));
    });
    it("shows an edit that couldn't be sent, since it holds up the chat", async () => {
        const room = await testRoom(client, [...chatStates(), text(FRIEND, "hi")]);
        start();
        source.outbox.restore([
            { id: "q", chatId: CHAT, accountId: "whatsapp", text: "new", at: 1, edits: "$far", state: "failed" },
        ]);
        client.emit(sdk.RoomEvent.Name, room);
        await vi.waitFor(() => expect(chat()?.preview).toBe("Edit not sent: new"));
        expect(source.snapshot().unsent).toBe(1);
    });
});

describe("the outbox", () => {
    const listed = () => source.snapshot().outbox?.map((u) => [u.message.queuedId, u.stage, u.accountId]);
    const failed = { chatId: CHAT, accountId: "whatsapp", text: "x", at: 1 };

    it("lists a message with no answer, never repeats it by itself, and lets go of it once it is settled", async () => {
        await testRoom(client, [...chatStates(), text(FRIEND, "hi")]);
        start();
        const answer = answers["/send/"]!;
        answers["/send/"] = () => {
            // The guard isn't between this client and the network, so this notes in its place that the request left.
            for (const entry of guard.sending.values()) entry.left = true;
            return Promise.reject(new TypeError("Failed to fetch"));
        };
        source.send(CHAT, { text: "lost" });
        source.send(CHAT, { text: "next" });
        await vi.waitFor(() => expect(listed()?.map(([, stage]) => stage)).toEqual(["unknown", "blocked"]));
        const id = String(listed()?.[0]?.[0]);
        expect(listed()?.[0]?.[2]).toBe(source.snapshot().accounts[0]?.id);
        answers["/send/"] = answer;
        source.setStatus({ kind: "offline", text: "Offline" });
        source.setStatus({ kind: "live", text: "Up to date" });
        await new Promise((r) => setTimeout(r, 100));
        expect(sent("/send/")).toHaveLength(1);
        source.retry(CHAT, id);
        await vi.waitFor(() => expect(sent("/send/").map((r) => r.body.body)).toEqual(["lost", "lost", "next"]));
        // The same id is used again, so that the server can drop a repeat.
        expect(sent("/send/")[1]?.path).toBe(sent("/send/")[0]?.path);
        await vi.waitFor(() => expect(listed()).toBeUndefined());
    });
    it("says so at once when the connection goes and comes back", async () => {
        await testRoom(client, [...chatStates(), text(FRIEND, "hi")]);
        start();
        source.setStatus({ kind: "offline", text: "Offline" });
        source.send(CHAT, { text: "later" });
        await vi.waitFor(() => expect(listed()?.map(([, stage]) => stage)).toEqual(["waiting"]));
        source.setStatus({ kind: "live", text: "Up to date" });
        await vi.waitFor(() => expect(sent("/send/")).toHaveLength(1));
        await vi.waitFor(() => expect(listed()).toBeUndefined());
    });
    it("isn't kept with the saved chat list, where it could outlive what it shows", async () => {
        await testRoom(client, [...chatStates(), text(FRIEND, "hi")]);
        start();
        source.outbox.restore([{ ...failed, id: "q", state: "failed", text: "held words" }]);
        source.setStatus({ kind: "offline", text: "Offline" });
        await vi.waitFor(() => expect(listed()).toHaveLength(1));
        expect(source.saved().snapshot.outbox).toBeUndefined();
    });
    it("still lists a message whose chat is gone", async () => {
        await testRoom(client, [...chatStates(), text(FRIEND, "hi")]);
        start();
        source.outbox.restore([{ ...failed, id: "q", chatId: "!gone:beeper.local", state: "failed" }]);
        source.setStatus({ kind: "offline", text: "Offline" });
        await vi.waitFor(() => expect(listed()?.map(([id]) => id)).toEqual(["q"]));
    });
});
