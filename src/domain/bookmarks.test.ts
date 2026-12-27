import { describe, expect, it } from "vitest";
import { canMark, isMarked, markKey } from "./bookmarks.ts";
import type { Message } from "./types.ts";

const message = (over: Partial<Message> = {}): Message => ({
    id: "$1",
    chatId: "!a:s",
    senderId: "@rosa:s",
    senderName: "Rosa",
    mine: false,
    at: 1,
    body: { kind: "text", text: "hello" },
    reactions: [],
    ...over,
});

describe("bookmarks", () => {
    it("tells messages with the same id in different chats apart", () => {
        const list = [{ chatId: "!a:s", id: "$1", at: 1 }];
        expect(isMarked(list, message())).toBe(true);
        expect(isMarked(list, message({ chatId: "!b:s" }))).toBe(false);
        expect(isMarked(undefined, message())).toBe(false);
        expect(markKey({ chatId: "!a:s", id: "$1" })).not.toBe(markKey({ chatId: "!b:s", id: "$1" }));
    });
    it("can be put on words and on files", () => {
        expect(canMark(message())).toBe(true);
        expect(canMark(message({ mine: true, delivery: "delivered" }))).toBe(true);
    });
    it("can't be put on what goes away, can't be read or hasn't arrived", () => {
        expect(canMark(message({ disappears: {} }))).toBe(false);
        expect(canMark(message({ queuedId: "~1", delivery: "waiting" }))).toBe(false);
        expect(canMark(message({ mine: true, delivery: "failed" }))).toBe(false);
        expect(canMark(message({ body: { kind: "deleted" } }))).toBe(false);
        expect(canMark(message({ body: { kind: "locked", reason: "No key" } }))).toBe(false);
    });
});
