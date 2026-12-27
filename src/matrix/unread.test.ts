// @vitest-environment happy-dom
import * as sdk from "matrix-js-sdk";
import type { MatrixClient, Room } from "matrix-js-sdk";
import { beforeEach, describe, expect, it } from "vitest";
import type { Json } from "../beeper/formats.ts";
import { FRIEND, ME, people, raw, receive, testClient, testRoom, text } from "./testing.ts";
import { UnreadMessages } from "./unread.ts";

let client: MatrixClient;
let messages: UnreadMessages;
beforeEach(() => {
    client = testClient();
    messages = new UnreadMessages();
});

/** Three messages of someone else, the oldest first. */
const three = () => [text(FRIEND, "a"), text(FRIEND, "b"), text(FRIEND, "c")] as const;
const idOf = (e: Json) => String(e.event_id);
const chatWith = async (events: Json[], count: number, id?: string) => {
    const room = await testRoom(client, [...people(), ...events], id);
    room.setUnreadNotificationCount(sdk.NotificationCountType.Total, count);
    room.getLiveTimeline().setPaginationToken("p1", sdk.EventTimeline.BACKWARDS);
    return room;
};
const readUpTo = (room: Room, e: Json, type = "m.read") => {
    const content = { [idOf(e)]: { [type]: { [ME]: { ts: 1 } } } };
    room.addReceipt(new sdk.MatrixEvent({ type: "m.receipt", content, room_id: room.roomId }));
};
/** A page of older events, given with the oldest first as in the chat. */
const page = (room: Room, events: Json[], from: string, end?: string) => {
    const newestFirst = events.toReversed().map((e) => new sdk.MatrixEvent({ ...e, room_id: room.roomId }));
    messages.passed(room, newestFirst, { from, ...(end ? { end } : {}) });
};

describe("where the read position is known", () => {
    it("gives what comes after it in the server's order, whatever the clocks and the count say", async () => {
        const [a, b, c] = [
            text(FRIEND, "a", { origin_server_ts: 9000 }),
            text(FRIEND, "b", { origin_server_ts: 1 }),
            text(FRIEND, "c", { origin_server_ts: 5000 }),
        ];
        const room = await chatWith([a, b, c], 3);
        readUpTo(room, a);
        expect(messages.in(room)).toEqual([idOf(c), idOf(b)]);
        readUpTo(room, b, "m.read.private");
        expect(messages.in(room)).toEqual([idOf(c)]);
    });
    it("goes by the marker of other apps, and by what the person said themselves", async () => {
        const [a, b, c] = three();
        const room = await chatWith([a, b, c], 3);
        room.addAccountData([new sdk.MatrixEvent({ type: "m.fully_read", content: { event_id: idOf(b) } })]);
        expect(messages.in(room)).toEqual([idOf(c)]);
        const later = text(FRIEND, "d");
        await receive(room, [text(ME, "mine"), later]);
        expect(messages.in(room)).toEqual([idOf(later)]);
    });
    it("keeps the chats of a merged chat apart", async () => {
        const [mine, theirs] = [three(), three()];
        const one = await chatWith([...mine], 1, "!one:s");
        const two = await chatWith([...theirs], 3, "!two:s");
        readUpTo(one, mine[1]);
        expect(messages.in(one)).toEqual([idOf(mine[2])]);
        expect(messages.in(two)).toHaveLength(3);
    });
});

describe("where it isn't", () => {
    it("gives only as many of the newest as the server counts, with those that can't be read", async () => {
        const [a, b, c] = three();
        const locked = raw("m.room.encrypted", FRIEND, { algorithm: "m.megolm.v1.aes-sha2", ciphertext: "x" });
        const room = await chatWith([a, b, c, locked], 2);
        readUpTo(room, text(FRIEND, "long ago"));
        expect(messages.in(room)).toEqual([idOf(locked), idOf(c)]);
        room.setUnreadNotificationCount(sdk.NotificationCountType.Total, 0);
        expect(messages.in(room)).toEqual([]);
    });
    it("goes on in the older messages that search read, until it finds the position", async () => {
        const [before, a, b] = three();
        const now = text(FRIEND, "now");
        const room = await chatWith([now], 9);
        readUpTo(room, before);
        expect(messages.in(room)).toEqual([idOf(now)]);
        page(room, [b], "p1", "p2");
        page(room, [before, a], "p2");
        expect(messages.in(room)).toEqual([idOf(now), idOf(b), idOf(a)]);
    });
    it("leaves out older messages that don't follow on from the loaded ones", async () => {
        const [a, b, c] = three();
        const room = await chatWith([c], 9);
        page(room, [a], "elsewhere", "p1");
        expect(messages.in(room)).toEqual([idOf(c)]);
        page(room, [b], "p1", "p2");
        expect(messages.in(room)).toEqual([idOf(c), idOf(b)]);
        messages.forget(room.roomId);
        expect(messages.in(room)).toEqual([idOf(c)]);
    });
    it("counts a message once that was loaded in the chat after search read it", async () => {
        const [a, b, c] = three();
        const room = await chatWith([c], 9);
        page(room, [a, b], "p1");
        await receive(room, [b]);
        expect(messages.in(room).toSorted()).toEqual([a, b, c].map(idOf).toSorted());
    });
});
