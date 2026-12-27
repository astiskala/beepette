import { expect, it } from "vitest";
import { keepSame } from "./same.ts";
import type { Message } from "./types.ts";

const message = (id: string, more: Partial<Message> = {}): Message => ({
    id,
    chatId: "x",
    senderId: "a",
    senderName: "A",
    mine: false,
    at: 1,
    body: { kind: "text", text: "hi" },
    reactions: [{ key: "👍", label: "👍", count: 1, mine: false }],
    ...more,
});

it("keeps the object of a message in which nothing changed, however deep", () => {
    const before = [message("1"), message("2"), message("3"), message("4"), message("5")];
    const now = [
        message("1"),
        message("2", { body: { kind: "text", text: "ho" } }),
        message("3", { reactions: [{ key: "👍", label: "👍", count: 2, mine: false }] }),
        message("4", { delivery: "sent" }),
        message("6"),
        message("5"),
    ];
    const kept = keepSame(before, now);
    expect(kept).toEqual(now);
    expect(kept.map((m) => before.includes(m))).toEqual([true, false, false, false, false, true]);
});
it("notices something that is gone", () => {
    const now = message("1");
    delete now.reactions;
    expect(keepSame([message("1")], [now])[0]).toBe(now);
    expect(keepSame([now], [message("1")])[0]).not.toBe(now);
});
it("doesn't take a list for an object", () => {
    const [a, b] = [
        { ...message("1"), v: [] },
        { ...message("1"), v: {} },
    ];
    expect(keepSame([a], [b])[0]).toBe(b);
});
