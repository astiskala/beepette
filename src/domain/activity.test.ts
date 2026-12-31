import { describe, expect, it } from "vitest";
import { naming, type ActivityQuery } from "./activity.ts";
import { entryOf, type Entry } from "./findable.ts";
import { SearchIndex } from "./search.ts";
import type { Body, Message } from "./types.ts";

const ME = "@me:s";
let at = 0;
const entry = (id: string, more: Partial<Entry> = {}): Entry => ({
    chatId: "a",
    id,
    at: ++at,
    sender: "Dana",
    by: "@dana:s",
    text: id,
    ...more,
});
const mine = (id: string, more: Partial<Entry> = {}) => entry(id, { mine: true, sender: "You", by: ME, ...more });
const activity = (entries: Entry[], query: Partial<ActivityQuery> = {}, now?: number) => {
    const index = new SearchIndex();
    index.restore(entries);
    const found = index.activity({ chatIds: ["a", "b"], part: "all", most: 50, unread: {}, ...query }, now);
    return { ...found, ids: found.items.map((i) => i.entry.id) };
};

describe("who a message names", () => {
    const text = (rich?: string): Body => ({
        kind: "text",
        text: "Me, look",
        ...(rich ? { rich: [{ tag: "b", children: [{ tag: "mention", person: rich, children: ["Me"] }] }] } : {}),
    });
    it("goes by links and lists of ids, and never by a name in the text", () => {
        expect(naming(text(), undefined, ME, false)).toBeUndefined();
        expect(naming(text("@other:s"), ["@other:s"], ME, false)).toBeUndefined();
        expect(naming(text(ME), undefined, ME, true)).toBe("surely");
        expect(naming(text(), [ME], ME, false)).toBe("surely");
        expect(naming(text(), ME, ME, false)).toBeUndefined();
        expect(naming({ kind: "deleted" }, undefined, ME, false)).toBeUndefined();
    });
    it("isn't sure of the list that comes with a reply", () => {
        expect(naming(text(), [ME], ME, true)).toBe("perhaps");
    });
});

describe("activity", () => {
    it("collects mentions and replies of others, newest first, and counts each kind", () => {
        const found = activity([
            mine("question"),
            entry("answer", { to: "question" }),
            entry("both", { to: "question", names: "surely" }),
            entry("mention", { names: "surely" }),
            entry("neither", { to: "answer" }),
            mine("own", { names: "surely", to: "question" }),
        ]);
        expect(found.ids).toEqual(["mention", "both", "answer"]);
        expect(found.counts).toEqual({ all: 3, mentions: 2, replies: 2, threads: 0 });
        expect(found.count).toBe(6);
    });
    it("counts a replay once but keeps separate replies with identical words and times", () => {
        const index = new SearchIndex();
        const first = entry("one", { to: "question", text: "Yes" });
        const second = { ...first, id: "two" };
        index.restore([mine("question"), first, first]);
        index.put({ ...first });
        index.put(second);
        const found = index.activity({ chatIds: ["a"], part: "all", most: 5, unread: { a: ["one", "two"] } });
        expect(found.items.map((i) => i.entry.id).sort()).toEqual(["one", "two"]);
        expect(found).toMatchObject({ counts: { all: 2, replies: 2 }, fresh: { a: 2 } });
    });
    it("takes a reply that lists the person for a reply, unless it answers someone else", () => {
        const found = activity([
            mine("mine"),
            entry("theirs"),
            entry("to mine", { to: "mine", names: "perhaps" }),
            entry("to theirs", { to: "theirs", names: "perhaps" }),
            entry("known", { to: "gone", names: "perhaps", answers: true }),
        ]);
        expect(found.items.map((i) => [i.entry.id, i.mention, i.reply])).toEqual([
            ["known", false, true],
            ["to theirs", true, false],
            ["to mine", false, true],
        ]);
    });
    it("knows a reply once the older message it answers was read", () => {
        const index = new SearchIndex();
        const query: ActivityQuery = { chatIds: ["a"], part: "replies", most: 9, unread: {} };
        const question = mine("question");
        index.put(entry("answer", { to: "question" }));
        expect(index.activity(query).items).toEqual([]);
        index.put(question);
        expect(index.activity(query).items).toHaveLength(1);
    });
    it("keeps to one part, to the chats asked for, and to so many messages, but counts all", () => {
        const all = [
            entry("1", { names: "surely" }),
            entry("2", { answers: true }),
            entry("3", { names: "surely" }),
            entry("4", { names: "surely", chatId: "b" }),
        ];
        expect(activity(all, { part: "mentions" }).ids).toEqual(["4", "3", "1"]);
        expect(activity(all, { part: "replies" }).ids).toEqual(["2"]);
        expect(activity(all, { chatIds: ["b"] })).toMatchObject({ ids: ["4"], count: 1 });
        expect(activity(all, { most: 1 })).toMatchObject({ ids: ["4"], counts: { all: 4 } });
        expect(activity([])).toMatchObject({ ids: [], count: 0 });
    });
    it("calls new only what is known to be unread, in each chat by itself", () => {
        const all = [
            entry("read", { names: "surely" }),
            entry("new", { names: "surely" }),
            entry("new", { names: "surely", chatId: "b" }),
            entry("newest"),
        ];
        const fresh = (unread: ActivityQuery["unread"]) => {
            const found = activity(all, { unread });
            return [found.items.filter((i) => i.fresh).map((i) => [i.entry.chatId, i.entry.id]), found.fresh];
        };
        expect(fresh({ a: ["new", "newest"] })).toEqual([[["a", "new"]], { a: 1 }]);
        // The index doesn't hold the message that is unread.
        expect(fresh({ a: ["locked"] })).toEqual([[], {}]);
        expect(fresh({})).toEqual([[], {}]);
    });
    it("leaves out what was deleted or has disappeared", () => {
        const index = new SearchIndex();
        index.put(entry("deleted", { names: "surely" }));
        index.put(entry("timed", { names: "surely", until: 500 }));
        const query: ActivityQuery = { chatIds: ["a"], part: "all", most: 9, unread: {} };
        index.remove("a", "deleted");
        expect(index.activity(query, 499).items).toHaveLength(1);
        expect(index.activity(query, 500)).toMatchObject({ items: [], count: 0 });
    });
    it("follows an edit that adds or takes away the mention", () => {
        const index = new SearchIndex();
        const query: ActivityQuery = { chatIds: ["a"], part: "all", most: 9, unread: {} };
        const change = (names: Entry["names"], id: string) =>
            index.edit({ chatId: "a", id: "x", by: "@dana:s", text: "y", at: ++at, edit: id, ...(names && { names }) });
        index.put(entry("x"));
        change("perhaps", "e1");
        expect(index.activity(query).counts.mentions).toBe(1);
        change(undefined, "e2");
        expect(index.activity(query).counts.mentions).toBe(0);
    });
    it("notes that a message has a spoiler, so that its words stay covered", () => {
        const body: Body = { kind: "text", text: "he did it", rich: [{ tag: "spoiler", children: ["he did it"] }] };
        const m = { id: "s", chatId: "a", senderId: "@dana:s", senderName: "Dana", mine: false, at: 5, body };
        expect(entryOf(m)).toMatchObject({ spoils: true });
    });
    it("keeps a sticker only if it has to do with the person, and never finds it by search", () => {
        const sticker: Message = {
            id: "s",
            chatId: "a",
            senderId: "@dana:s",
            senderName: "Dana",
            mine: false,
            at: 5,
            body: { kind: "sticker", name: "hills", mime: "image/png" },
        };
        expect(entryOf(sticker)).toBeUndefined();
        const kept = entryOf(sticker, { to: "q" });
        expect(kept).toMatchObject({ sticker: true, text: "" });
        const index = new SearchIndex();
        if (kept) index.put(kept);
        expect(index.find("", { narrow: { sender: "Dana" } }).hits).toEqual([]);
    });
});

describe("threads in activity", () => {
    const reply = (id: string, more: Partial<Entry> = {}) => entry(id, { thread: "root", to: "root", ...more });
    const threads = (entries: Entry[], query: Partial<ActivityQuery> = {}, now?: number) => {
        const found = activity(entries, { part: "threads", ...query }, now);
        return found.threads.map((t) => [t.chatId, t.root, t.last.id, t.count, t.why]);
    };
    it("lists those the person started, replied in or is mentioned in, the latest reply first", () => {
        const all = [
            mine("own"),
            entry("theirs"),
            entry("naming"),
            entry("about me", { names: "surely" }),
            entry("other"),
            reply("1", { thread: "other", to: "other" }),
            reply("2", { thread: "about me", to: "about me" }),
            reply("3", { thread: "naming", to: "naming", names: "surely" }),
            mine("4", { thread: "theirs", to: "theirs" }),
            reply("5", { thread: "theirs", to: "theirs" }),
            reply("6", { thread: "own", to: "own" }),
        ];
        const known = [
            ["a", "own", "6", 1, "started"],
            ["a", "theirs", "5", 2, "replied"],
            ["a", "naming", "3", 1, "mentioned"],
            ["a", "about me", "2", 1, "mentioned"],
        ];
        expect(threads(all)).toEqual(known);
        expect(threads(all, { everyThread: true })).toEqual([...known, ["a", "other", "1", 1, undefined]]);
        expect(activity(all).counts.threads).toBe(4);
        expect(activity(all).threads).toEqual([]);
        expect(activity(all, { part: "threads", most: 1 })).toMatchObject({ threads: [{ root: "own" }], items: [] });
    });
    it("makes no thread of ordinary replies, and tells threads with the same name in two chats apart", () => {
        const all = [
            mine("root"),
            entry("answer", { to: "root" }),
            mine("root", { chatId: "b" }),
            reply("in a"),
            reply("in b", { chatId: "b" }),
            reply("also in b", { chatId: "b" }),
        ];
        expect(threads(all)).toEqual([
            ["b", "root", "also in b", 2, "started"],
            ["a", "root", "in a", 1, "started"],
        ]);
        expect(threads(all, { chatIds: ["a"] })).toHaveLength(1);
        expect(threads([mine("root"), entry("answer", { to: "root" })])).toEqual([]);
    });
    it("keeps a thread whose first message isn't known, and finds it whatever its time", () => {
        const known = activity([mine("mine", { thread: "root" })], { part: "threads" }).threads[0];
        expect(known).toMatchObject({ root: "root", why: "replied" });
        expect(known).not.toHaveProperty("first");
        const answered = activity([reply("1", { answers: true })], { part: "threads" }).threads[0];
        expect(answered).toMatchObject({ why: "started" });
        const early = [reply("early", { at: 5 }), mine("root", { at: 9 })];
        expect(activity(early, { part: "threads" }).threads[0]?.first?.id).toBe("root");
    });
    it("leaves out what was deleted or has disappeared, and says what goes next", () => {
        const index = new SearchIndex();
        for (const e of [mine("root"), reply("1", { until: 700 }), reply("2", { until: 500 }), reply("3")]) {
            index.put(e);
        }
        const query: ActivityQuery = { chatIds: ["a"], part: "threads", most: 9, unread: {} };
        const now = (at: number) => index.activity(query, at).threads[0];
        expect(now(499)).toMatchObject({ count: 3, ending: { id: "2" } });
        expect(now(500)).toMatchObject({ count: 2, ending: { id: "1" } });
        index.remove("a", "3");
        expect(now(500)).toMatchObject({ count: 1, last: { id: "1" } });
        index.remove("a", "root");
        expect(now(500)).toBeUndefined();
        expect(now(700)).toBeUndefined();
    });
    it("counts only the replies that are known to be unread, and none of the person's own", () => {
        const all = [mine("root"), reply("read"), reply("new"), mine("own", { thread: "root" })];
        const found = activity(all, { part: "threads", unread: { a: ["new", "own", "elsewhere"] } });
        expect(found.threads[0]?.fresh).toBe(1);
        // The badge stays about mentions and replies.
        expect(found.fresh).toEqual({ a: 1 });
    });
    it("copes with thousands of threads", () => {
        const all = Array.from({ length: 5000 }, (_, i) => [
            mine(`r${i}`),
            reply(`x${i}`, { thread: `r${i}`, to: `r${i}` }),
        ]).flat();
        const start = performance.now();
        const found = activity(all, { part: "threads", most: 50 });
        expect(performance.now() - start).toBeLessThan(1000);
        expect([found.threads.length, found.counts.threads]).toEqual([50, 5000]);
    });
});
