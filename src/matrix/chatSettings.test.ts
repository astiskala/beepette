// @vitest-environment happy-dom
import * as sdk from "matrix-js-sdk";
import type { MatrixClient, Room } from "matrix-js-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Json } from "../beeper/formats.ts";
import { guardedFetch, newGuard, type GuardState } from "./guard.ts";
import { MatrixSource } from "./source.ts";
import { BOT, CHAT, FRIEND, people, raw, receive, state, testClient, testRoom, text } from "./testing.ts";

const bridge = (request: boolean, id = "whatsapp") =>
    state(
        "m.bridge",
        {
            bridgebot: BOT,
            protocol: { id, displayname: id },
            channel: request ? { "com.beeper.message_request": true } : {},
            "com.beeper.room_type.v2": "dm",
        },
        "bridge",
    );
const features = (more: Json) => state("com.beeper.room_features", { reply: 2, ...more }, "bridge");
const BUTTON = { message_request: { accept_with_button: 2, accept_with_message: 2 } };
const TIMERS = { disappearing_timer: { types: ["", "after_send"], timers: [86_400_000, 604_800_000] } };
const power = state("m.room.power_levels", { state_default: 0 });
const WEEK = { seconds: 604_800, from: "sending" } as const;

let requests: { path: string; body: Json }[];
let client: MatrixClient;
let guard: GuardState;
let source: MatrixSource;

const open = async (...events: Json[]): Promise<Room> => {
    const room = await testRoom(client, [...people(), power, ...events, text(FRIEND, "hi")]);
    source = new MatrixSource(undefined, () => undefined, guard);
    source.attach(client);
    source.setChanges("on");
    return room;
};
/** The room doesn't tell the client by itself here, as it would after a sync. */
const arrive = async (room: Room, events: Json[]) => {
    await receive(room, events);
    client.emit(sdk.RoomEvent.Name, room);
};
const report = (of: string, status: string, more: Json = {}) =>
    raw("com.beeper.message_send_status", BOT, {
        status,
        "m.relates_to": { rel_type: "m.reference", event_id: of },
        ...more,
    });
const asked = (part: string) => requests.filter((r) => r.path.includes(part));

beforeEach(() => {
    requests = [];
    guard = newGuard();
    const answer: typeof fetch = (input, init) => {
        const path = decodeURIComponent(new URL(input instanceof Request ? input.url : input).pathname);
        if (init?.method === "PUT") requests.push({ path, body: JSON.parse(init.body as string) as Json });
        const body = path.includes("/state/") ? { event_id: "$set" } : { event_id: "$sent", chunk: [] };
        return Promise.resolve(new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } }));
    };
    client = testClient(guardedFetch("https://matrix.example", guard, undefined, answer));
});
afterEach(() => void vi.useRealTimers());

describe("accepting a message request", () => {
    it("asks the bridge, and is done once the chat is no request any more", async () => {
        const room = await open(bridge(true), features(BUTTON));
        expect(source.snapshot().chats[0]).toMatchObject({ aside: "request" });
        const done = source.accept(CHAT);
        await vi.waitFor(() => expect(asked("com.beeper.accept_message_request")).toHaveLength(1));
        expect(asked("com.beeper.accept_message_request")[0]?.body).toEqual({});
        await arrive(room, [bridge(false)]);
        await done;
        expect(source.snapshot().chats[0]).not.toHaveProperty("aside");
        await source.accept(CHAT);
        expect(asked("com.beeper.accept_message_request")).toHaveLength(1);
    });
    it("says why when the network turns it down", async () => {
        const room = await open(bridge(true), features(BUTTON));
        const done = source.accept(CHAT);
        const failed = expect(done).rejects.toThrow("They closed their account");
        await vi.waitFor(() => expect(requests).toHaveLength(1));
        await arrive(room, [report("$sent", "FAIL_PERMANENT", { message: "They closed their account" })]);
        await failed;
    });
    it("sends nothing where the network has no button for it, or it's unclear which network that is", async () => {
        await open(bridge(true), features({ message_request: { accept_with_message: 2 } }));
        expect(source.snapshot().chats[0]?.capabilities.requests).toEqual({ button: false });
        await expect(source.accept(CHAT)).rejects.toThrow("doesn't allow that");
        expect(requests).toEqual([]);
    });
});

describe("changing when messages disappear", () => {
    it("writes what the network offers, and waits for its answer", async () => {
        const room = await open(bridge(false), features(TIMERS));
        expect(source.snapshot().chats[0]?.capabilities.timers).toEqual({
            from: ["sending"],
            seconds: [86_400, 604_800],
        });
        const done = source.setTimer(CHAT, WEEK);
        await vi.waitFor(() => expect(requests).toHaveLength(1));
        expect(requests[0]).toMatchObject({
            path: expect.stringContaining("/state/com.beeper.disappearing_timer") as string,
            body: { type: "after_send", timer: 604_800_000 },
        });
        await arrive(room, [report("$set", "SUCCESS")]);
        await done;
    });
    it("can stop it again", async () => {
        const room = await open(bridge(false), features(TIMERS));
        const done = source.setTimer(CHAT, undefined);
        await vi.waitFor(() => expect(requests[0]?.body).toEqual({}));
        await arrive(room, [report("$set", "SUCCESS")]);
        await done;
    });
    it("says so when the network refuses", async () => {
        const room = await open(bridge(false), features(TIMERS));
        const failed = expect(source.setTimer(CHAT, WEEK)).rejects.toThrow("Only admins");
        await vi.waitFor(() => expect(requests).toHaveLength(1));
        await arrive(room, [report("$set", "FAIL_PERMANENT", { message: "Only admins" })]);
        await failed;
    });
    it("offers and sends nothing the network doesn't list, or the person has no right to", async () => {
        const room = await open(bridge(false), features(TIMERS));
        await expect(source.setTimer(CHAT, { seconds: 60, from: "sending" })).rejects.toThrow("doesn't allow");
        await expect(source.setTimer(CHAT, { ...WEEK, from: "reading" })).rejects.toThrow("doesn't allow");
        await arrive(room, [state("m.room.power_levels", { state_default: 50 })]);
        await expect(source.setTimer(CHAT, WEEK)).rejects.toThrow("doesn't allow");
        await arrive(room, [power, features({})]);
        await expect(source.setTimer(CHAT, WEEK)).rejects.toThrow("doesn't allow");
        expect(requests).toEqual([]);
    });
});

describe("reacting", () => {
    const reacting = async () => {
        const room = await open(bridge(false), features({ reaction: 2 }));
        const id = room.getLiveTimeline().getEvents().at(-1)?.getId() ?? "";
        const done = source.react(CHAT, id, "👍", true);
        return { room, done };
    };
    const arrived = () => vi.waitFor(() => expect(asked("/send/m.reaction")).toHaveLength(1));
    it("says why when the network turns it down", async () => {
        const { room, done } = await reacting();
        const failed = expect(done).rejects.toThrow("Reactions need a subscription");
        await arrived();
        await arrive(room, [report("$sent", "FAIL_PERMANENT", { message: "Reactions need a subscription" })]);
        await failed;
    });
    it("says nothing when the network takes it, or never tells", async () => {
        const { room, done } = await reacting();
        await arrived();
        await arrive(room, [report("$sent", "SUCCESS")]);
        await done;

        vi.useFakeTimers({ shouldAdvanceTime: true });
        const silent = await reacting();
        await vi.waitFor(() => expect(asked("/send/m.reaction")).toHaveLength(2));
        await vi.advanceTimersByTimeAsync(20_000);
        await silent.done;
    });
});
