// @vitest-environment happy-dom
import * as sdk from "matrix-js-sdk";
import type { MatrixClient, Room } from "matrix-js-sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Json } from "../beeper/formats.ts";
import { guardedFetch, newGuard, type GuardState } from "./guard.ts";
import { MatrixSource } from "./source.ts";
import { BOT, CHAT, FRIEND, ME, member, raw, receive, state, STRANGER, testClient, testRoom, text } from "./testing.ts";

const bridge = (kind: "group" | "dm" = "group") =>
    state(
        "m.bridge",
        { bridgebot: BOT, protocol: { id: "whatsapp", displayname: "WhatsApp" }, "com.beeper.room_type.v2": kind },
        "bridge",
    );
const ALL: Json = {
    state: { "m.room.name": { level: 2 }, "m.room.topic": { level: 2 } },
    member_actions: { invite: 2, kick: 2 },
    delete_chat: true,
};
const features = (more: Json) => state("com.beeper.room_features", more, "bridge");
const power = (mine: number) =>
    state("m.room.power_levels", { state_default: 50, invite: 50, kick: 50, users: { [ME]: mine, [BOT]: 100 } });

let requests: { path: string; body: Json }[];
/** The chats that a bridge was told are being viewed. */
let views: string[];
/** How the bridge answers that, or 0 if its answer is lost, and how the server answers what is sent. */
let [viewing, sending] = [200, 200];
let client: MatrixClient;
let guard: GuardState;
let source: MatrixSource;

const open = async (...events: Json[]): Promise<Room> => {
    const people = [member(ME, "Me"), member(FRIEND, "Dana")];
    // The library knows nobody's rights in a room without this.
    const create = state("m.room.create", { room_version: "10" });
    const room = await testRoom(client, [create, ...people, power(50), ...events, text(FRIEND, "hi")]);
    source = new MatrixSource(undefined, () => undefined, guard);
    source.attach(client);
    source.setChanges("on");
    return room;
};
const arrive = async (room: Room, events: Json[]) => {
    await receive(room, events);
    client.emit(sdk.RoomEvent.Name, room);
};
const report = (of: string, status: string, message?: string) =>
    raw("com.beeper.message_send_status", BOT, {
        status,
        ...(message ? { message } : {}),
        "m.relates_to": { rel_type: "m.reference", event_id: of },
    });
const can = () => source.snapshot().chats[0]?.capabilities;

beforeEach(() => {
    requests = [];
    views = [];
    [viewing, sending] = [200, 200];
    guard = newGuard();
    const answer: typeof fetch = (input, init) => {
        const path = decodeURIComponent(new URL(input instanceof Request ? input.url : input).pathname);
        if (init?.method === "PUT") requests.push({ path, body: JSON.parse(init.body as string) as Json });
        const isView = path.includes("/viewing_chat/");
        if (isView) views.push(path);
        if (isView && !viewing) return Promise.reject(new TypeError("lost"));
        const status = (isView && viewing) || (path.includes("/send/") && sending) || 200;
        const refusal = { errcode: status === 403 ? "M_FORBIDDEN" : "M_NOT_FOUND" };
        const answered = path.includes("/state/") ? { event_id: "$set" } : { event_id: "$sent", chunk: [] };
        const body = JSON.stringify(status === 200 ? answered : refusal);
        return Promise.resolve(new Response(body, { status, headers: { "Content-Type": "application/json" } }));
    };
    client = testClient(guardedFetch("https://matrix.example", guard, undefined, answer));
});

describe("what a group offers", () => {
    it("is what the network and the person's rights in the group both allow", async () => {
        const room = await open(bridge(), features(ALL));
        expect(can()).toMatchObject({ group: { name: true, about: true, add: true, remove: true }, deleteChat: true });
        await arrive(room, [power(0)]);
        await vi.waitFor(() => expect(can()).not.toHaveProperty("group"));
        expect(can()).toMatchObject({ deleteChat: true });
        await arrive(room, [power(50), features({ member_actions: { kick: 2, invite: -2 } })]);
        await vi.waitFor(() => expect(can()?.group).toEqual({ remove: true }));
        expect(can()).not.toHaveProperty("deleteChat");
    });
    it("is nothing in a chat with one person", async () => {
        await open(bridge("dm"), features(ALL));
        expect(can()).not.toHaveProperty("group");
        await expect(source.editGroup(CHAT, { name: "New" })).rejects.toThrow("doesn't allow");
        expect(requests).toEqual([]);
    });
});

describe("changing a group", () => {
    it("writes only what changed, and waits for the network's answer", async () => {
        const room = await open(bridge(), features(ALL));
        const done = source.editGroup(CHAT, { name: "Book club" });
        await vi.waitFor(() => expect(requests).toHaveLength(1));
        expect(requests[0]).toMatchObject({
            path: expect.stringMatching(/\/state\/m\.room\.name\/?$/) as string,
            body: { name: "Book club" },
        });
        await arrive(room, [report("$set", "SUCCESS")]);
        await done;
        expect(requests).toHaveLength(1);
    });
    it("says why when the network refuses", async () => {
        const room = await open(bridge(), features(ALL));
        const failed = expect(source.editGroup(CHAT, { about: "Mondays" })).rejects.toThrow("Only admins");
        await vi.waitFor(() => expect(requests[0]?.body).toEqual({ topic: "Mondays" }));
        await arrive(room, [report("$set", "FAIL_PERMANENT", "Only admins")]);
        await failed;
    });
    it("takes someone out, and adds someone, by naming exactly them", async () => {
        const room = await open(bridge(), features(ALL));
        const out = source.setMember(CHAT, FRIEND, false);
        await vi.waitFor(() => expect(requests).toHaveLength(1));
        expect(requests[0]).toMatchObject({
            path: expect.stringContaining(`/state/m.room.member/${FRIEND}`) as string,
            body: { membership: "leave" },
        });
        await arrive(room, [report("$set", "SUCCESS")]);
        await out;
        const into = source.setMember(CHAT, STRANGER, true);
        await vi.waitFor(() => expect(requests[1]?.body).toEqual({ membership: "invite" }));
        await into;
    });
    it("never takes out the person themself or a bot", async () => {
        const room = await open(bridge(), features(ALL));
        await arrive(room, [member(BOT, "Bot")]);
        await expect(source.setMember(CHAT, ME, false)).rejects.toThrow("isn't in this group");
        await expect(source.setMember(CHAT, BOT, false)).rejects.toThrow("isn't in this group");
        expect(requests).toEqual([]);
    });
});

describe("deleting a chat", () => {
    it("asks the network, for the person only, and is done once the chat is gone", async () => {
        const room = await open(bridge(), features(ALL));
        const done = source.deleteChat(CHAT);
        await vi.waitFor(() => expect(requests).toHaveLength(1));
        expect(requests[0]).toMatchObject({
            path: expect.stringContaining("/send/com.beeper.delete_chat/") as string,
            body: {},
        });
        room.updateMyMembership("leave");
        client.emit(sdk.RoomEvent.Name, room);
        await done;
    });
    it("asks unencrypted in an encrypted channel, where members may send nothing else", async () => {
        const locked = state("m.room.encryption", { algorithm: "m.megolm.v1.aes-sha2" });
        const channel = (events: Json) => state("m.room.power_levels", { events_default: 50, events });
        const room = await open(bridge(), features(ALL), locked, channel({ "com.beeper.delete_chat": 0 }));
        const done = source.deleteChat(CHAT);
        await vi.waitFor(() => expect(requests).toHaveLength(1));
        expect(requests[0]?.path).toContain("/send/com.beeper.delete_chat/");
        await arrive(room, [report("$sent", "SUCCESS")]);
        await done;
    });
    describe("without the right to ask for it", () => {
        const named = state(
            "m.bridge",
            {
                bridgebot: BOT,
                protocol: { id: "telegram", displayname: "Telegram" },
                "com.beeper.bridge_name": "telegram",
                "com.beeper.room_type.v2": "group",
            },
            "bridge",
        );
        const rights = (level: number) =>
            state("m.room.power_levels", { events_default: 42, events: { "com.beeper.delete_chat": level } });

        it.each([
            ["", 200],
            [", also when it answers with an error", 500],
            [", also when its answer is lost", 0],
        ])("has the bridge bring the rights up to date first%s", async (_when, status) => {
            viewing = status;
            const room = await open(named, features(ALL), rights(95));
            expect(can()).toMatchObject({ deleteChat: true });
            const done = source.deleteChat(CHAT);
            await vi.waitFor(() => expect(views).toHaveLength(1));
            expect(views[0]).toContain(`com.beeper.bridge/telegram/_matrix/provision/v3/viewing_chat/${CHAT}`);
            // Long enough for the answer to be read.
            await new Promise((r) => setTimeout(r, 50));
            expect(requests).toEqual([]);
            await arrive(room, [rights(0)]);
            await vi.waitFor(() => expect(requests).toHaveLength(1));
            await arrive(room, [report("$sent", "SUCCESS")]);
            await done;
        });
        it("still asks where the bridge can't do that, and says so if the server refuses", async () => {
            [viewing, sending] = [404, 403];
            await open(named, features(ALL), rights(95));
            await expect(source.deleteChat(CHAT)).rejects.toThrow("network's own app");
            expect(views).toHaveLength(1);
            expect(requests).toHaveLength(1);
        });
    });
    it("says so when it declines a message request", async () => {
        const request = state(
            "m.bridge",
            {
                bridgebot: BOT,
                protocol: { id: "signal", displayname: "Signal" },
                channel: { "com.beeper.message_request": true },
                "com.beeper.room_type.v2": "dm",
            },
            "bridge",
        );
        const room = await open(request, features(ALL));
        const done = source.deleteChat(CHAT);
        await vi.waitFor(() => expect(requests[0]?.body).toEqual({ from_message_request: true }));
        await arrive(room, [report("$sent", "SUCCESS")]);
        await done;
    });
    it("keeps the chat and says why when the network refuses", async () => {
        const room = await open(bridge(), features(ALL));
        const failed = expect(source.deleteChat(CHAT)).rejects.toThrow("Try again later");
        await vi.waitFor(() => expect(requests).toHaveLength(1));
        await arrive(room, [report("$sent", "FAIL_PERMANENT", "Try again later")]);
        await failed;
    });
    it("sends nothing where the network doesn't offer it", async () => {
        await open(bridge(), features({}));
        await expect(source.deleteChat(CHAT)).rejects.toThrow("doesn't allow");
        expect(requests).toEqual([]);
    });
});
