// @vitest-environment happy-dom
import * as sdk from "matrix-js-sdk";
import type { MatrixClient } from "matrix-js-sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Json } from "../beeper/formats.ts";
import { MatrixSource } from "./source.ts";
import {
    bridged,
    CHAT,
    FRIEND,
    ME,
    people,
    raw,
    receive,
    state,
    STRANGER,
    testClient,
    testRoom,
    text,
} from "./testing.ts";

const HOUR = 3_600_000;
let client: MatrixClient;
let older: Json[];
let asked: string[];
let fail: string;

const json = (body: unknown) =>
    new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
const start = (): MatrixSource => {
    const source = new MatrixSource(undefined, () => undefined);
    source.attach(client);
    source.setStatus({ kind: "live", text: "Up to date" });
    source.setChanges("on");
    return source;
};
const create = (content: Json, sender = ME) => state("m.room.create", content, "", sender);
const reminder = (event_id: string, at: unknown, sender = ME, more: Json = {}) =>
    raw(
        "com.beeper.message_reminder",
        sender,
        {
            "com.beeper.relates_to": { rel_type: "com.beeper.message_reminder", room_id: CHAT, event_id },
            remind_at_ms: at,
        },
        more,
    );
const remindersRoom = (...events: Json[]) =>
    testRoom(client, [create({ type: "com.beeper.reminders" }), ...events], "!reminders:beeper.com");

beforeEach(async () => {
    older = [];
    asked = [];
    fail = "";
    client = testClient((input) => {
        const path = decodeURIComponent(new URL(input instanceof Request ? input.url : input).pathname);
        asked.push(path);
        if (fail && path.includes(fail)) return Promise.reject(new TypeError("Failed to fetch"));
        return Promise.resolve(json(path.includes("/messages") ? { chunk: older, start: "s" } : { chunk: [] }));
    });
    await testRoom(client, [...people(), bridged(), text(FRIEND, "Hello")]);
});

describe("reminders", () => {
    const at = Date.now() + HOUR;
    it("shows the ones the person set, and nobody else's", async () => {
        await remindersRoom(reminder("$a", at), reminder("$b", at, STRANGER), reminder("$c", "soon"));
        expect(start().snapshot().reminders).toEqual([{ chatId: CHAT, messageId: "$a", at }]);
    });
    it("goes by the newest one for a message", async () => {
        await remindersRoom(reminder("$a", at), reminder("$a", at + HOUR));
        expect(start().snapshot().reminders).toEqual([{ chatId: CHAT, messageId: "$a", at: at + HOUR }]);
    });
    it("drops one that is dismissed", async () => {
        const room = await remindersRoom(reminder("$a", at, ME, { event_id: "$r" }));
        const source = start();
        await receive(room, [raw("m.room.redaction", ME, { redacts: "$r" }, { redacts: "$r" })]);
        client.emit(sdk.RoomEvent.Name, room);
        await vi.waitFor(() => expect(source.snapshot().reminders).toEqual([]));
    });
    it("tells the screen when one comes due, and keeps it as Beeper does", async () => {
        await testRoom(client, [...people(), bridged()]);
        await remindersRoom(reminder("$a", Date.now() + 80));
        const source = start();
        const told = vi.fn();
        await new Promise((r) => setTimeout(r, 40));
        source.subscribe(told);
        await vi.waitFor(() => expect(told).toHaveBeenCalled());
        expect(source.snapshot().reminders).toHaveLength(1);
    });
    it("finds those set before what the first sync holds", async () => {
        const room = await remindersRoom(reminder("$a", at));
        room.getLiveTimeline().setPaginationToken("more", sdk.EventTimeline.BACKWARDS);
        older = [{ ...reminder("$old", at + 5), room_id: room.roomId }];
        const source = start();
        await vi.waitFor(() => expect(room.getLiveTimeline().getEvents()).toHaveLength(2));
        client.emit(sdk.RoomEvent.Name, room);
        await vi.waitFor(() => expect(source.snapshot().reminders?.map((r) => r.messageId)).toEqual(["$old", "$a"]));
        expect(asked.filter((p) => p.includes("/messages"))).toHaveLength(1);
    });
    it("says when some can't be read, still shows the others, and catches up once it is connected again", async () => {
        const broken = await remindersRoom(reminder("$a", at));
        const other = await testRoom(client, [create({ type: "com.beeper.reminders" })], "!more:beeper.com");
        for (const r of [broken, other]) r.getLiveTimeline().setPaginationToken("more", sdk.EventTimeline.BACKWARDS);
        fail = broken.roomId;
        older = [{ ...reminder("$old", at + 5), room_id: other.roomId }];
        const source = start();
        const ids = () => source.snapshot().reminders?.map((r) => r.messageId);
        await vi.waitFor(() => expect([ids(), source.snapshot().remindersMissing]).toEqual([["$a", "$old"], true]));
        fail = "";
        older = [];
        client.emit(sdk.ClientEvent.Sync, sdk.SyncState.Syncing, sdk.SyncState.Reconnecting);
        await vi.waitFor(() => expect(source.snapshot().remindersMissing).toBeFalsy(), { timeout: 5000 });
        expect(ids()).toEqual(["$a", "$old"]);
    });
    // Beeper's server makes the room, not the person.
    it("reads a room that Beeper's server made, but only what the person put there", async () => {
        const made = create({ type: "com.beeper.reminders" }, "@server:beeper.com");
        await testRoom(client, [made, reminder("$a", at), reminder("$b", at, STRANGER)], "!reminders:beeper.com");
        expect(start().snapshot().reminders).toEqual([{ chatId: CHAT, messageId: "$a", at }]);
    });
});

describe("snoozed chats", () => {
    const snooze = (until: unknown) =>
        client
            .getRoom(CHAT)
            ?.addAccountData([
                new sdk.MatrixEvent({ type: "com.beeper.chats.snoozed", content: { snoozed_until_ms: until } }),
            ]);
    const until = (source: MatrixSource) => source.snapshot().chats[0]?.snoozedUntil;
    it("come back when their time is up", async () => {
        vi.useFakeTimers();
        const at = Date.now() + HOUR;
        snooze(at);
        const source = start();
        expect(until(source)).toBe(at);
        await vi.advanceTimersByTimeAsync(HOUR + 100);
        expect(until(source)).toBeUndefined();
        vi.useRealTimers();
    });
    it("are back once Beeper clears the snooze, and stay when it is unfamiliar", () => {
        for (const none of [undefined, "x", Date.now() - 1]) {
            snooze(none);
            expect(until(start())).toBeUndefined();
        }
    });
});

describe("labels", () => {
    const label = (id: string, name: string, chats: string[], creator = ME) =>
        testRoom(
            client,
            [
                create({ type: "m.space", "com.beeper.label": true }, creator),
                state("m.room.name", { name }, "", creator),
                state("com.beeper.label.color", { color_index: 8 }, "", creator),
                ...chats.map((c) => state("m.space.child", { via: ["beeper.com"] }, c, creator)),
                state("m.space.child", {}, "!taken-out:beeper.local", creator),
            ],
            id,
        );
    it("lists the person's own, with the chats in them", async () => {
        await label("!l:beeper.com", "Trip", [CHAT]);
        await label("!theirs:elsewhere.example", "Not mine", [CHAT], STRANGER);
        const source = start();
        expect(source.snapshot().labels).toEqual([{ id: "!l:beeper.com", name: "Trip", colour: 8, chatIds: [CHAT] }]);
        expect(source.snapshot().chats.map((c) => c.id)).toEqual([CHAT]);
    });
});

it("never writes anything about them", async () => {
    await remindersRoom(reminder("$a", Date.now() + HOUR));
    start();
    await new Promise((r) => setTimeout(r, 100));
    expect(asked.filter((p) => /state|account_data|send|redact/.test(p))).toEqual([]);
});

it("knows that the chats arrived, even when there are none", () => {
    const source = new MatrixSource(undefined, () => undefined);
    expect(source.snapshot().first).toBe(true);
    source.attach(client);
    expect(source.snapshot().first).toBeUndefined();
});
