import { describe, expect, it } from "vitest";
import type { Conversation } from "./inbox.ts";
import { isOf, partsOf, replyCount, threadId, threadOf, threadsIn } from "./threads.ts";
import type { Message } from "./types.ts";

const message = (id: string, more: Partial<Message> = {}): Message => ({
    id,
    chatId: "a",
    senderId: "zofia",
    senderName: "Zofia",
    mine: false,
    at: 1,
    body: { kind: "text", text: id },
    ...more,
});
const by = (name: string) => ({ senderId: name.toLowerCase(), senderName: name });

describe("threads", () => {
    it("are named by their chat, whatever is in the id of the message", () => {
        expect([partsOf(threadId("!a:s", "$1/2")), partsOf("!a:s")]).toEqual([
            { chatId: "!a:s", root: "$1/2" },
            undefined,
        ]);
        const c = { id: "merged", chats: [{ id: "a" }, { id: "b" }] } as unknown as Conversation;
        expect(["merged", "a/1", "b/1", "ab/1", "c/1", "a"].map((id) => isOf(c, id))).toEqual([
            true,
            true,
            true,
            false,
            false,
            false,
        ]);
    });
    it("counts the replies and names who wrote them, the latest first and each once", () => {
        const list = [
            message("root"),
            message("1", { thread: "root", ...by("Soren") }),
            message("2", { thread: "root", ...by("Greta"), senderPicture: "g" }),
            message("3", { thread: "root", ...by("Soren") }),
            message("4", { thread: "root", ...by("Viktor") }),
            message("5", { thread: "root" }),
        ];
        const thread = threadsIn(list).get("a/root");
        expect(thread?.count).toBe(5);
        expect(thread?.people.map((p) => p.name)).toEqual(["Zofia", "Viktor", "Soren"]);
        expect(threadsIn(list.slice(0, 3)).get("a/root")?.people[0]).toEqual({
            id: "greta",
            name: "Greta",
            picture: "g",
        });
    });
    it("leaves ordinary replies out", () => {
        const answer = message("1", { replyTo: { id: "root", senderName: "Zofia", text: "root" } });
        expect(threadsIn([message("root"), answer]).size).toBe(0);
    });
    it("counts locked replies, but none that were deleted or have disappeared", () => {
        const list = [
            message("1", { thread: "root", body: { kind: "locked", reason: "No key" } }),
            message("2", { thread: "root", body: { kind: "deleted", expired: true } }),
        ];
        expect(threadsIn(list).get("a/root")?.count).toBe(1);
        expect(threadsIn(list.slice(1)).size).toBe(0);
    });
    it("keeps chats apart", () => {
        const list = [message("1", { thread: "root" }), message("2", { thread: "root", chatId: "b" })];
        expect([...threadsIn(list).keys()].sort()).toEqual(["a/root", "b/root"]);
    });
    it("finds the first message and the replies, in the order of the chat", () => {
        const [root, one, other, two] = [
            message("root"),
            message("1", { thread: "root" }),
            message("other"),
            message("2", { thread: "root" }),
        ];
        expect(threadOf([root, one, other, two], "root")).toEqual({ first: root, replies: [one, two] });
        expect(threadOf([one], "root")).toEqual({ first: undefined, replies: [one] });
    });
    it("puts the number of replies in words", () => {
        expect([1, 2].map(replyCount)).toEqual(["1 reply", "2 replies"]);
    });
});
