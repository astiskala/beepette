import { expect, it } from "vitest";
import { progressOf, type Queued } from "./outbox.ts";
import type { Message } from "./types.ts";
import { byChat, type Unsent } from "./unsent.ts";

const stages = (...states: Queued["state"][]) =>
    progressOf(states.map((state, i) => ({ id: `${i}`, chatId: "a", accountId: "wa", text: "", at: i, state }))).map(
        (p) => p.stage,
    );
const unsent = (chatId: string, id: string, at: number): Unsent => ({
    message: { chatId, id, at } as Message,
    accountId: "wa",
    stage: "waiting",
});

it("only calls a message blocked when one before it needs the person", () => {
    expect(stages("waiting", "waiting")).toEqual(["waiting", "waiting"]);
    expect(stages("sending", "waiting")).toEqual(["sending", "waiting"]);
    expect(stages("unknown", "waiting", "waiting")).toEqual(["unknown", "blocked", "blocked"]);
    expect(stages("failed", "waiting")).toEqual(["failed", "blocked"]);
});

it("never takes a later failure for a blocked message, since the person can settle it", () => {
    expect(stages("failed", "failed", "unknown", "waiting")).toEqual(["failed", "failed", "unknown", "blocked"]);
});

it("lists the chat that has waited longest first, and keeps the order inside each", () => {
    // The second message of a chat can have an earlier time, when a clock was changed.
    const list = [unsent("a", "a1", 5), unsent("b", "b1", 2), unsent("a", "a2", 1), unsent("b", "b2", 9)];
    expect(byChat(list).map((u) => u.message.id)).toEqual(["b1", "b2", "a1", "a2"]);
});
