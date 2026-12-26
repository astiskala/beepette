// @vitest-environment happy-dom
import * as sdk from "matrix-js-sdk";
import type { Room } from "matrix-js-sdk";
import { describe, expect, it } from "vitest";
import type { Json } from "../beeper/formats.ts";
import { isMessage, toMessage } from "./messages.ts";
import { typingIn, withReaders } from "./others.ts";
import { BOT, bridged, FRIEND, ME, member, people, raw, receive, testClient, testRoom, text } from "./testing.ts";

const OTHER = "@whatsapp_2:beeper.local";
const room = (events: Json[]) =>
    testRoom(testClient(), [...people(), member(OTHER, "Farid Noor"), bridged(), ...events]);
const read = (r: Room, who: string, event: Json) =>
    r.addReceipt(
        new sdk.MatrixEvent({
            type: "m.receipt",
            room_id: r.roomId,
            content: { [event.event_id as string]: { "m.read": { [who]: { ts: 1 } } } },
        }),
    );
const stateNow = (r: Room) => r.getLiveTimeline().getState(sdk.EventTimeline.FORWARDS)!;
const seen = (r: Room) => {
    const events = r.getLiveTimeline().getEvents();
    const list = events.filter(isMessage).map((e) => toMessage(r, e, ME));
    return withReaders(r, list, ME).map((m) => m.seen);
};

describe("who has seen the person's messages", () => {
    it("counts everything up to where someone has read, and nothing after", async () => {
        const [a, b, c] = [text(ME, "one"), text(ME, "two"), text(ME, "three")];
        const r = await room([a, b, c]);
        expect(seen(r)).toEqual([undefined, undefined, undefined]);
        read(r, FRIEND, b);
        expect(seen(r)).toEqual([["Dana Reyes"], ["Dana Reyes"], undefined]);
        read(r, OTHER, a);
        expect(seen(r)).toEqual([["Dana Reyes", "Farid Noor"], ["Dana Reyes"], undefined]);
    });
    it("leaves out the bridge's bot, the person, and messages from others", async () => {
        const [a, b] = [text(ME, "one"), text(FRIEND, "two")];
        const r = await room([a, b]);
        read(r, BOT, b);
        read(r, ME, b);
        const [mine, theirs] = seen(r);
        expect(theirs).toBeUndefined();
        expect(mine ?? []).not.toContain("WhatsApp bridge");
        expect(mine ?? []).not.toContain("Me Myself");
    });
    it("says nothing about a message the network turned down", async () => {
        const a = text(ME, "one");
        const failed = raw("com.beeper.message_send_status", BOT, {
            status: "FAIL_PERMANENT",
            "m.relates_to": { rel_type: "m.reference", event_id: a.event_id },
        });
        const r = await room([a, failed]);
        read(r, FRIEND, failed);
        expect(seen(r)).toEqual([undefined]);
    });
});

describe("who is typing", () => {
    it("names the others only", async () => {
        const r = await room([text(FRIEND, "hi")]);
        const typing = (...user_ids: string[]) =>
            stateNow(r).setTypingEvent(new sdk.MatrixEvent({ type: "m.typing", content: { user_ids } }));
        expect(typingIn(r, ME)).toEqual([]);
        typing(ME, FRIEND, BOT);
        expect(typingIn(r, ME)).toEqual(["Dana Reyes"]);
        typing();
        expect(typingIn(r, ME)).toEqual([]);
        await receive(r, []);
    });
});
