// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type { Json } from "../beeper/formats.ts";
import { bodyText } from "../domain/preview.ts";
import { withChanges } from "./changes.ts";
import { isMessage } from "./messages.ts";
import * as sdk from "matrix-js-sdk";
import { BOT, bridged, FRIEND, ME, people, raw, testClient, testRoom, text } from "./testing.ts";

const OTHER = "@whatsapp_2:beeper.local";
const moved = (who: string, by: string, from: string | undefined, to: string, more: Json = {}): Json =>
    raw(
        "m.room.member",
        by,
        { membership: to, displayname: who === OTHER ? "Farid Noor" : "Dana Reyes", ...more },
        { state_key: who, unsigned: from ? { prev_content: { membership: from, displayname: "Farid Noor" } } : {} },
    );
const named = (name: string, before: string | undefined, more: Json = {}): Json =>
    raw(
        "m.room.name",
        FRIEND,
        { name, ...more },
        { state_key: "", unsigned: before === undefined ? {} : { prev_content: { name: before } } },
    );

async function lines(events: Json[], group = true): Promise<string[]> {
    const room = await testRoom(testClient(), [...people(), bridged()]);
    const made = events.map((e) => new sdk.MatrixEvent(e));
    return withChanges(room, made, ME, group, isMessage).map((m) => bodyText(m.body));
}

describe("what changed in a group", () => {
    it("says who joined, left or was removed", async () => {
        expect(
            await lines([
                text(FRIEND, "hi"),
                moved(OTHER, OTHER, "invite", "join"),
                text(FRIEND, "welcome"),
                moved(OTHER, OTHER, "join", "leave"),
                text(FRIEND, "oh"),
                moved(OTHER, FRIEND, "join", "leave"),
            ]),
        ).toEqual(["hi", "Farid Noor joined", "welcome", "Farid Noor left", "oh", "Farid Noor was removed"]);
    });
    it("puts several in a row on one line", async () => {
        const all = [text(FRIEND, "hi"), moved(OTHER, OTHER, "leave", "join"), moved(FRIEND, FRIEND, "leave", "join")];
        expect(await lines(all)).toEqual(["hi", "Farid Noor and Dana Reyes joined"]);
    });
    it("says when the group gets another name", async () => {
        expect(await lines([text(FRIEND, "hi"), named("Boats", "Ferries"), named("Boats", "Boats")])).toEqual([
            "hi",
            "Dana Reyes changed the name to “Boats”",
        ]);
    });
    it("leaves out what the bridge asks to, its own bots, new pictures, and changes it can't be sure of", async () => {
        const quiet = { "com.beeper.exclude_from_timeline": true };
        expect(
            await lines([
                text(FRIEND, "hi"),
                moved(OTHER, OTHER, "leave", "join", quiet),
                moved(BOT, BOT, "leave", "join"),
                moved(OTHER, OTHER, "join", "join"),
                moved(OTHER, OTHER, undefined, "leave"),
                named("Boats", "Ferries", quiet),
                named("Dana and Farid", "Farid", { "fi.mau.implicit_name": true }),
                named("Boats", undefined),
            ]),
        ).toEqual(["hi"]);
    });
    it("isn't upset by an event named after something built into the language", async () => {
        const odd = ["constructor", "valueOf", "toString", "__proto__"].map((type) =>
            raw(type, FRIEND, { name: "x" }, { state_key: "" }),
        );
        expect(await lines([text(FRIEND, "hi"), ...odd])).toEqual(["hi"]);
    });
    it("leaves out how the group was set up, and everything in a chat of two", async () => {
        const start = raw("m.room.create", BOT, {}, { state_key: "" });
        const join = moved(OTHER, OTHER, "invite", "join");
        expect(await lines([start, join, text(FRIEND, "hi")])).toEqual(["hi"]);
        expect(await lines([text(FRIEND, "hi"), join], false)).toEqual(["hi"]);
    });
});
