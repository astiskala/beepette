// @vitest-environment happy-dom
import * as sdk from "matrix-js-sdk";
import { expect, it } from "vitest";
import type { Json } from "../beeper/formats.ts";
import { LatestMessages } from "./latest.ts";
import type { Lookups } from "./lookups.ts";
import type { Latest } from "./saved.ts";
import { BOT, bridged, CHAT, FRIEND, ME, people, raw, testClient, testRoom, text } from "./testing.ts";

const ordered = (event: Json, order: number): Json => ({ ...event, unsigned: { "com.beeper.hs.order": order } });

/** A chat whose newest message was looked up, so that only what came after it is loaded. */
async function lookedUp(...after: Json[]) {
    const client = testClient(() => Promise.resolve(new Response("{}")));
    const room = await testRoom(client, [...people(), bridged(), ...after]);
    const found = new sdk.MatrixEvent({ ...ordered(text(ME, "Lunch?"), 7), room_id: CHAT });
    const id = found.getId()!;
    const lookups = { newest: new Map([[CHAT, found]]), again: () => undefined } as unknown as Lookups;
    const read = (saved?: Partial<Latest>) => {
        const latest: Latest = { id, at: 5, mine: true, preview: "You: Lunch?", done: true, ...saved };
        const messages = new LatestMessages(saved ? { [CHAT]: latest } : {}, (e) => e.getType() === "m.room.message");
        return messages.read(room, ME, false, lookups)?.progress;
    };
    return { room, id, read };
}

it("counts a receipt on something later than a message that was looked up", async () => {
    const later = ordered(
        raw("m.reaction", BOT, { "m.relates_to": { rel_type: "m.annotation", event_id: "$else", key: "👍" } }),
        9,
    );
    const { room, id, read } = await lookedUp(later);
    expect(read()).toEqual({ id, delivery: "accepted" });
    const content = { [String(later.event_id)]: { "m.read": { [FRIEND]: { ts: 1 } } } };
    room.addReceipt(new sdk.MatrixEvent({ type: "m.receipt", content, room_id: CHAT }));
    expect(read()).toEqual({ id, delivery: "accepted", seen: ["Dana Reyes"] });
});

it("keeps what was known of a message that was looked up, unless it failed or is another message", async () => {
    const { room, id, read } = await lookedUp();
    const progress = { id, delivery: "delivered", seen: ["Dana Reyes"] } as const;
    expect(read({ progress: { ...progress, seen: ["Dana Reyes"] } })).toEqual(progress);
    expect(read({ id: "$older", progress: { id: "$older", delivery: "delivered" } })).toEqual({
        id,
        delivery: "accepted",
    });
    const failed = { status: "FAIL_PERMANENT", "m.relates_to": { rel_type: "m.reference", event_id: id } };
    await room.addLiveEvents(
        [new sdk.MatrixEvent({ ...raw("com.beeper.message_send_status", BOT, failed), room_id: CHAT })],
        { addToState: false },
    );
    expect(read({ progress: { ...progress, seen: ["Dana Reyes"] } })).toBeNull();
});
