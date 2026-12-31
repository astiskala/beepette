// @vitest-environment happy-dom
import * as sdk from "matrix-js-sdk";
import type { MatrixClient, Room } from "matrix-js-sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Json } from "../beeper/formats.ts";
import type { Message } from "../domain/types.ts";
import { guardedFetch, newGuard, type GuardState } from "./guard.ts";
import { MatrixSource } from "./source.ts";
import {
    BOT,
    bridged,
    CHAT,
    FRIEND,
    ME,
    member,
    native,
    PEER,
    people,
    raw,
    receive,
    state,
    STRANGER,
    testClient,
    testRoom,
    text,
} from "./testing.ts";

const anyFile = { mime_types: { "*/*": 2 }, caption: 2 };
const can = { reply: 2, reaction: 2, edit: 2, delete: 2, file: { "m.file": anyFile, "m.image": anyFile } };
const features = (content: Json = can, key = "bridge", sender = BOT) =>
    state("com.beeper.room_features", content, key, sender);
const other = () => state("m.bridge", { bridgebot: BOT, protocol: { id: "signal" } }, "other");
const login = (receiver?: string) =>
    state(
        "m.bridge",
        {
            bridgebot: BOT,
            protocol: { id: "whatsapp", displayname: "WhatsApp" },
            channel: receiver ? { "fi.mau.receiver": receiver } : {},
        },
        "bridge",
    );
const file = { info: { kind: "file", name: "a.txt", mime: "text/plain" } as const, data: new Blob(["file"]) };

const photo = {
    info: { kind: "image", name: "a.jpg", mime: "image/jpeg" } as const,
    data: new Blob(["original"]),
    small: { data: new Blob(["small"]), width: 1, height: 1, bytes: 5 },
};
const encryption = () => state("m.room.encryption", { algorithm: "m.megolm.v1.aes-sha2" });

let full: boolean;
let left: string[];
let bodies: Json[];
let during: Record<string, () => Promise<void> | void>;
let client: MatrixClient;
let guard: GuardState;
let source: MatrixSource;
const json = (body: unknown) => Response.json(body);
const problem = () => source.page(CHAT).messages.at(-1)?.problem;
const writes = () =>
    left.filter((p) => /\/(?:send|redact|upload)/.test(p)).map((p) => /send|redact|upload/.exec(p)?.[0]);
const live = () => source.setStatus({ kind: "live", text: "Up to date" });
/** Opens a chat with someone on a network. */
const open = (...events: Json[]) => openRoom([...people(), ...events]);
const openRoom = async (events: Json[]): Promise<Room> => {
    const room = await testRoom(client, events);
    const files = new Map<string, Blob>();
    source = new MatrixSource(undefined, () => undefined, guard, {
        saveOutbox: () => Promise.resolve(),
        putFile: (id, data) => (full ? Promise.reject(new Error("full")) : Promise.resolve(void files.set(id, data))),
        getFile: async (id) => files.get(id)?.arrayBuffer(),
        dropFile: () => Promise.resolve(),
    });
    source.attach(client);
    source.setChanges("on");
    return room;
};

beforeEach(() => {
    full = false;
    left = [];
    bodies = [];
    during = {};
    guard = newGuard();
    const answer: typeof fetch = async (input, init) => {
        const path = decodeURIComponent(new URL(input instanceof Request ? input.url : input).pathname);
        left.push(path);
        if (typeof init?.body === "string") bodies.push(JSON.parse(init.body) as Json);
        await Object.entries(during).find(([part]) => path.includes(part))?.[1]();
        if (path.endsWith("/upload")) return json({ content_uri: "mxc://x/y" });
        if (path.endsWith("/messages")) return json({ chunk: [], start: "s" });
        return json(path.includes("/members") ? { chunk: [] } : { event_id: `$e${left.length}` });
    };
    client = testClient(guardedFetch("https://matrix.example", guard, undefined, answer));
});

describe("where a waiting message goes", () => {
    it("is checked against the chat as it is now, not as it was last drawn", async () => {
        const room = await open(bridged(), features(), text(FRIEND, "hi"));
        source.send(CHAT, { text: "for WhatsApp" });
        await receive(room, [other()]);
        live();
        await vi.waitFor(() => expect(problem()).toMatch(/network or account changed/));
        expect(writes()).toEqual([]);
    });
    it("is checked again after an upload", async () => {
        const room = await open(bridged(), features(), text(FRIEND, "hi"));
        during["/upload"] = () => receive(room, [other()]);
        source.send(CHAT, { text: "", file });
        live();
        await vi.waitFor(() => expect(problem()).toMatch(/network or account changed/));
        expect(writes()).toEqual(["upload"]);
    });
    it("sends no file in the clear once its chat is encrypted", async () => {
        const room = await open(bridged(), features(), text(FRIEND, "hi"));
        during["/media/config"] = () => receive(room, [encryption()]);
        source.send(CHAT, { text: "", file });
        live();
        await vi.waitFor(() => expect(problem()).toMatch(/became encrypted/));
        expect(writes()).toEqual([]);
    });
    it("is checked between the smaller picture and the file", async () => {
        const room = await open(bridged(), features(), text(FRIEND, "hi"));
        during["/upload"] = () => receive(room, [other()]);
        source.send(CHAT, { text: "", file: photo });
        live();
        await vi.waitFor(() => expect(problem()).toMatch(/network or account changed/));
        expect(writes()).toEqual(["upload"]);
    });
    it("is off while the chat's records name two accounts", async () => {
        const second = { ...login("second"), state_key: "again" };
        await open(login("first"), second, features(), text(FRIEND, "hi"));
        expect(() => source.send(CHAT, { text: "x" })).toThrow(/more than one of your accounts/);
    });
    it("holds back a file this browser couldn't save, and sends it once it is saved", async () => {
        await open(bridged(), features(), text(FRIEND, "hi"));
        full = true;
        source.send(CHAT, { text: "", file });
        live();
        await vi.waitFor(() => expect(problem()).toMatch(/couldn't save it/));
        expect([writes(), source.unsaved]).toEqual([[], true]);
        full = false;
        source.retry(CHAT, source.outbox.in(CHAT)[0]!.id);
        await vi.waitFor(() => expect(writes()).toEqual(["upload", "send"]));
        expect(source.unsaved).toBe(false);
    });
    it("is checked as the request leaves, after everything that can take time", async () => {
        const room = await open(bridged(), features(), text(FRIEND, "hi"));
        const send = client.sendEvent.bind(client) as (...a: unknown[]) => Promise<never>;
        vi.spyOn(client, "sendEvent").mockImplementation(async (...a: unknown[]) => {
            await receive(room, [other()]);
            return send(...a);
        });
        source.send(CHAT, { text: "x" });
        live();
        await vi.waitFor(() => expect(problem()).toMatch(/network or account changed/));
        expect(writes()).toEqual([]);
    });
    it("holds back a reply whose thread would lose it, since the bridge would put it in the chat", async () => {
        const threads = features({ ...can, thread: 2 });
        const root = text(FRIEND, "Who can host?");
        const send = () => {
            const first = source.page(CHAT).messages.find((m) => m.id === root.event_id);
            if (!first) throw new Error("Not loaded");
            source.send(CHAT, { text: "I can", thread: { first, last: first.id } });
        };
        let room = await open(bridged(), threads, root);
        send();
        await receive(room, [
            { ...raw("m.room.redaction", FRIEND, {}), redacts: root.event_id, content: { redacts: root.event_id } },
        ]);
        live();
        await vi.waitFor(() => expect(problem()).toMatch(/was deleted/));
        expect(writes()).toEqual([]);

        room = await open(bridged(), threads, root);
        send();
        await receive(room, [{ ...features(), origin_server_ts: Date.now() + 1000 }]);
        live();
        await vi.waitFor(() => expect(problem()).toMatch(/doesn't allow that/));
        expect(send).toThrow(/doesn't allow that/);
        expect(writes()).toEqual([]);

        await open(bridged(), threads, text(FRIEND, "hi"));
        const thread = { id: String(root.event_id), last: String(root.event_id) };
        const at = { chatId: CHAT, accountId: "whatsapp", login: null };
        source.outbox.restore([{ id: "old", ...at, text: "I can", at: 1, state: "failed", thread }]);
        live();
        source.retry(CHAT, "old");
        await vi.waitFor(() => expect(problem()).toMatch(/isn't loaded/));
        expect(writes()).toEqual([]);
    });
    it("holds back a reply in a thread while the network may not have its first message", async () => {
        const mine = { ...text(ME, "Who can host?"), unsigned: { transaction_id: "beepette-1" } };
        await open(bridged(), features({ ...can, thread: 2 }), mine);
        const [first] = source.page(CHAT).messages;
        if (!first) throw new Error("Not loaded");
        const send = () => source.send(CHAT, { text: "I can", thread: { first, last: first.id } });
        expect(send).toThrow(/hasn't reached the network yet/);
    });
    it("holds for the account too, when there are two on one network", async () => {
        const room = await open(login("first"), features(), text(FRIEND, "hi"));
        source.send(CHAT, { text: "from the first" });
        await receive(room, [login("second")]);
        live();
        await vi.waitFor(() => expect(problem()).toMatch(/network or account changed/));
        expect(writes()).toEqual([]);
    });
    it("holds back a message saved without saying which account it was for", async () => {
        await open(login("first"), features(), text(FRIEND, "hi"));
        source.outbox.restore([
            { id: "old", chatId: CHAT, accountId: "whatsapp", text: "old", at: 1, state: "failed" },
        ]);
        live();
        source.retry(CHAT, "old");
        await vi.waitFor(() => expect(problem()).toMatch(/network or account changed/));
        expect(writes()).toEqual([]);
    });
    it("turns down a message written for a network the chat no longer has, before the screen shows it", async () => {
        const room = await open(bridged(), features(), text(FRIEND, "hi"));
        await receive(room, [other()]);
        expect(() => source.send(CHAT, { text: "x" })).toThrow(/network or account changed/);
        expect(source.outbox.in(CHAT)).toEqual([]);
    });
    it("still sends when nothing about the network changed", async () => {
        const room = await open(login("first"), features(), text(FRIEND, "hi"));
        source.send(CHAT, { text: "hello" });
        await receive(room, [login("first"), text(FRIEND, "meanwhile")]);
        live();
        await vi.waitFor(() => expect(writes()).toEqual(["send"]));
    });
});

describe("a chat between two people on Beeper", () => {
    const hello = () => text(PEER, "Lunch?");
    it("sends, and names Beeper as its network", async () => {
        await openRoom([...native(), hello()]);
        const { chats, networks } = source.snapshot();
        expect(chats.find((c) => c.id === CHAT)?.route).toEqual({ state: "clear", accountId: "beeper" });
        expect(networks).toMatchObject([{ id: "beeper", name: "Beeper" }]);
        source.send(CHAT, { text: "Yes" });
        live();
        await vi.waitFor(() => expect(writes()).toEqual(["send"]));
    });
    it.each([
        ["a bridge takes the chat over", () => bridged()],
        ["someone from a network turns out to be in it", () => member(FRIEND, "Dana")],
    ])("holds a waiting message back when %s", async (_, event) => {
        const room = await openRoom([...native(), hello()]);
        source.send(CHAT, { text: "for Beeper" });
        await receive(room, [event()]);
        live();
        await vi.waitFor(() => expect(problem()).toMatch(/network or account changed/));
        expect(writes()).toEqual([]);
    });
    it("counts a message as sent once Beeper has it, so that a thread can start from it", async () => {
        await openRoom([...native(), { ...text(ME, "Who can host?"), unsigned: { transaction_id: "beepette-1" } }]);
        const [first] = source.page(CHAT).messages;
        if (!first) throw new Error("Not loaded");
        expect(first.delivery).toBe("sent");
        source.send(CHAT, { text: "I can", thread: { first, last: first.id } });
        live();
        await vi.waitFor(() => expect(writes()).toEqual(["send"]));
    });
    it("stays closed where a bridged chat has lost its record", async () => {
        await open(state("m.room.create", {}), text(FRIEND, "hi"));
        expect(() => source.send(CHAT, { text: "x" })).toThrow(/no network recorded/);
    });
});

describe("a message whose outcome is unknown", () => {
    const unknown = { id: "txn", chatId: CHAT, accountId: "whatsapp", login: null, text: "x", at: 1 };
    const echo = (sender: string) => ({ ...text(sender, "x"), unsigned: { transaction_id: "txn" } });
    it("is settled only by the person's own message in the same chat", async () => {
        const room = await open(bridged(), features(), text(FRIEND, "hi"));
        const elsewhere = await testRoom(client, [...people(), bridged()], "!other:s");
        source.outbox.restore([{ ...unknown, state: "unknown" }]);
        source.outbox.restore([
            { ...unknown, state: "unknown" },
            { ...unknown, id: "second", chatId: "!other:s", state: "unknown" },
        ]);
        await receive(room, [echo(FRIEND)]);
        await receive(elsewhere, [echo(ME)]);
        client.emit(sdk.RoomEvent.Name, room);
        client.emit(sdk.RoomEvent.Name, elsewhere);
        await new Promise((r) => setTimeout(r, 80));
        expect(source.outbox.has("txn")).toBe(true);
        await receive(room, [echo(ME)]);
        client.emit(sdk.RoomEvent.Name, room);
        await vi.waitFor(() => expect(source.outbox.has("txn")).toBe(false));
    });
});

describe("marking as read", () => {
    it("goes no further than what the screen has been given", async () => {
        const seen = text(FRIEND, "seen");
        const room = await open(bridged(), features(), seen);
        expect(source.page(CHAT).messages).toHaveLength(1);
        await receive(room, [text(FRIEND, "not on screen yet")]);
        await source.organise(CHAT, { markedUnread: false });
        expect(bodies.find((b) => "read_markers" in b)).toMatchObject({ read_markers: { "m.read": seen.event_id } });
    });
    it("goes no further than what was there when the person did it", async () => {
        const seen = text(FRIEND, "seen");
        const room = await open(bridged(), features(), seen);
        const done = source.organise(CHAT, { markedUnread: false, archived: true });
        await receive(room, [text(FRIEND, "not seen")]);
        await done;
        expect(bodies.find((b) => "read_markers" in b)).toMatchObject({ read_markers: { "m.read": seen.event_id } });
    });
});

describe("what a chat allows", () => {
    it.each([
        ["a reply", (m: Message) => ({ text: "x", replyTo: m })],
        ["a file", () => ({ text: "", file })],
    ])("holds back %s that waited while the network stopped taking them", async (_what, draft) => {
        const room = await open(bridged(), features(), text(ME, "mine"));
        source.send(CHAT, draft(source.page(CHAT).messages[0]!));
        await receive(room, [features({})]);
        live();
        await vi.waitFor(() => expect(problem()).toMatch(/doesn't/));
        expect(writes()).toEqual([]);
    });
    it("holds back an edit whose message isn't loaded, once its time has passed or can't be told", async () => {
        await open(bridged(), features({ ...can, edit_max_age: 60 }), text(ME, "newer"));
        const now = Date.now();
        const saved = { chatId: CHAT, accountId: "whatsapp", login: null, text: "x", at: 1, state: "failed" as const };
        const edit = (id: string, more = {}) => ({ ...saved, id, edits: "$gone", ...more });
        source.outbox.restore([edit("late", { editsAt: now - 61_000 }), edit("old")]);
        live();
        source.retry(CHAT, "late");
        await vi.waitFor(() => expect(source.outbox.in(CHAT)[0]?.problem).toMatch(/doesn't allow/));
        source.discard(CHAT, "late");
        source.retry(CHAT, "old");
        await vi.waitFor(() => expect(source.outbox.in(CHAT)[0]?.problem).toMatch(/isn't loaded/));
        expect(writes()).toEqual([]);
        source.outbox.restore([edit("fine", { editsAt: now - 1000 })]);
        source.retry(CHAT, "fine");
        await vi.waitFor(() => expect(writes()).toEqual(["send"]));
    });
    it("doesn't answer a message of another chat", async () => {
        await open(bridged(), features(), text(FRIEND, "hi"));
        const other = { ...source.page(CHAT).messages[0]!, chatId: "!other:s" };
        expect(() => source.send(CHAT, { text: "x", replyTo: other })).toThrow(/another chat/);
    });
    it("adds only reactions the network accepts, but takes back any of the person's own", async () => {
        const mine = text(FRIEND, "hi");
        const id = String(mine.event_id);
        const relation = (key: string) => ({ "m.relates_to": { rel_type: "m.annotation", event_id: id, key } });
        const room = await open(bridged(), features({ ...can, allowed_reactions: ["👍"] }), mine);
        await expect(source.react(CHAT, id, "🎉", true)).rejects.toThrow(/doesn't accept/);
        expect(writes()).toEqual([]);
        // It ends once the network answers, which it doesn't here.
        void source.react(CHAT, id, "👍", true);
        await vi.waitFor(() => expect(writes()).toEqual(["send"]));
        const own = raw("m.reaction", ME, relation("🎉"));
        await receive(room, [own]);
        await source.react(CHAT, id, "🎉", false);
        expect(writes()).toEqual(["send", "redact"]);
    });
    const act = (id: string) =>
        Promise.allSettled([source.react(CHAT, id, "👍", true), source.remove(CHAT, id)]).then((all) =>
            all.map((r) => r.status),
        );
    it("changes nothing in a chat that can only be read", async () => {
        for (const bridges of [[], [bridged(), other()]]) {
            left = [];
            const mine = text(ME, "mine");
            await open(...bridges, features(), mine);
            expect(await act(String(mine.event_id))).toEqual(["rejected", "rejected"]);
            expect(writes()).toEqual([]);
        }
    });
    it("doesn't take a stranger's word, or another bridge's, for what the network can do", async () => {
        for (const claim of [features(can, "bridge", STRANGER), features(can, "elsewhere")]) {
            left = [];
            const mine = text(ME, "mine");
            await open(bridged(), claim, mine);
            expect(source.snapshot().chats[0]?.capabilities).toMatchObject({ react: false, delete: false });
            expect(await act(String(mine.event_id))).toEqual(["rejected", "rejected"]);
            expect(writes()).toEqual([]);
        }
    });
    it("does what the network declares", async () => {
        const mine = text(ME, "mine");
        await open(bridged(), features(), mine);
        void act(String(mine.event_id));
        await vi.waitFor(() => expect(writes()).toEqual(["send", "redact"]));
    });
    it("turns down an edit or a reply that was started before the network stopped allowing it", async () => {
        const mine = text(ME, "mine");
        const room = await open(bridged(), features(), mine);
        const m = source.page(CHAT).messages[0]!;
        await receive(room, [features({})]);
        expect(() => source.send(CHAT, { text: "x", edits: m })).toThrow(/doesn't allow/);
        expect(() => source.send(CHAT, { text: "x", replyTo: m })).toThrow(/doesn't allow/);
    });
    it("sends a reply kept from before a reload, though its message isn't loaded now", async () => {
        const room = await open(bridged(), features(), text(FRIEND, "hi"));
        const old = { ...source.page(CHAT).messages[0]!, id: "$older" };
        live();
        source.send(CHAT, { text: "yes", replyTo: old });
        await vi.waitFor(() => expect(writes()).toEqual(["send"]));
        await receive(room, [features({})]);
        expect(() => source.send(CHAT, { text: "x", replyTo: old })).toThrow(/doesn't allow/);
    });
    it("drops a waiting edit once its time has passed", async () => {
        const mine = { ...text(ME, "mine"), origin_server_ts: Date.now() };
        await open(bridged(), features({ ...can, edit_max_age: 60 }), mine);
        source.send(CHAT, { text: "x", edits: source.page(CHAT).messages[0]! });
        vi.spyOn(Date, "now").mockReturnValue(Date.now() + 120_000);
        live();
        await vi.waitFor(() => expect(problem()).toMatch(/doesn't allow/));
        vi.restoreAllMocks();
        expect(writes()).toEqual([]);
    });
});
