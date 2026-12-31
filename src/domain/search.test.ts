import { describe, expect, it } from "vitest";
import type { Entry, Narrow } from "./findable.ts";
import { SearchIndex, snippet } from "./search.ts";

let n = 0;
const entry = (text: string, o: Partial<Entry> = {}): Entry => ({
    chatId: "c",
    id: `m${n++}`,
    at: n,
    sender: "Ana Silva",
    text,
    ...o,
});
const filled = (...entries: Entry[]) => {
    const index = new SearchIndex();
    for (const e of entries) index.put(e);
    return index;
};
const texts = (index: SearchIndex, query: string, chats?: string[]) =>
    index.find(query, chats && { chats: new Set(chats) }).hits.map((h) => h.text);

describe("searching messages", () => {
    it("finds messages with every word, in any order, newest first", () => {
        const index = filled(entry("the blue van"), entry("a van"), entry("Van, but BLUE"));
        expect(texts(index, "blue van")).toEqual(["Van, but BLUE", "the blue van"]);
    });
    it("ignores accents and case, and finds part of a word and text without spaces", () => {
        const index = filled(entry("Café Zoë"), entry("我们明天见"));
        expect([texts(index, "cafe zoe"), texts(index, "明天")]).toEqual([["Café Zoë"], ["我们明天见"]]);
    });
    it("finds nothing for an empty search", () => {
        expect(texts(filled(entry("x")), "  ")).toEqual([]);
    });
    it("can look in some chats only", () => {
        const index = filled(entry("one", { chatId: "a" }), entry("one", { chatId: "b" }));
        expect(index.find("one", { chats: new Set(["b"]) }).hits.map((h) => h.chatId)).toEqual(["b"]);
    });
    it("counts only the selected chats and reports their oldest message, including equal dates", () => {
        const index = filled(
            entry("first", { at: 1 }),
            entry("second", { at: 5, chatId: "a" }),
            entry("third", { at: 5, chatId: "b" }),
        );
        expect(index.reach(new Set(["a", "b", "missing"]))).toEqual({ count: 2, since: 5 });
        expect(index.reach(new Set())).toEqual({ count: 0 });
        expect(index.oldest()).toEqual({ c: 1, a: 5, b: 5 });
        const saved = index.in("a");
        index.in("b", saved);
        expect(saved.map((e) => e.text)).toEqual(["second", "third"]);
        expect(saved[1]).not.toHaveProperty("folded");
    });
    it("tracks the next expiry through replacements and earlier arrivals", () => {
        const index = filled(entry("old", { id: "a", until: 5 }), entry("last", { until: 30 }));
        index.put(entry("later", { id: "a", until: 20 }));
        expect(index.expire(5)).toEqual([]);
        index.put(entry("early", { chatId: "b", until: 10 }));
        expect(index.expire(10)).toEqual(["b"]);
        expect(index.expire(19)).toEqual([]);
        expect(index.expire(20)).toEqual(["c"]);
        expect(index.reach().count).toBe(1);
        expect(index.expire(30)).toEqual(["c"]);
    });
    it("follows edits and deletions", () => {
        const index = filled(entry("old", { id: "1" }));
        expect(index.put(entry("new", { id: "1", at: 5 }))).toBe(true);
        expect([texts(index, "old"), texts(index, "new"), index.reach().count]).toEqual([[], ["new"], 1]);
        index.remove("c", "1");
        expect([texts(index, "new"), index.reach()]).toEqual([[], { count: 0 }]);
    });
    it("drops the words of a waiting edit with the message they were for", () => {
        const index = new SearchIndex();
        const waiting = { chatId: "c", id: "1", by: "a", text: "secret", at: 2, edit: "e" };
        index.edit(waiting);
        expect([index.remove("c", "1"), index.waiting()]).toEqual([true, []]);
        index.restore([], [waiting, { ...waiting, id: "2", edit: "f" }]);
        expect(index.waiting().map((e) => e.id)).toEqual(["2"]);
    });
    it("doesn't bring back words from an edit that was taken back while saved messages were loading", () => {
        const index = new SearchIndex();
        index.remove("c", "e");
        index.restore([entry("taken back", { id: "1", edit: { id: "e", at: 2 } }), entry("kept")]);
        expect(index.in("c").map((e) => e.text)).toEqual(["kept"]);
    });
    it("reports only real changes, so nothing is saved for nothing", () => {
        const e = entry("same");
        const index = filled(e);
        expect([index.put({ ...e }), index.remove("c", "other")]).toEqual([false, false]);
    });
    it("drops a disappearing message once its time is up", () => {
        const index = filled(entry("secret", { until: 100 }));
        expect(index.find("secret", { now: 99 }).hits).toHaveLength(1);
        expect(index.find("secret", { now: 100 }).hits).toHaveLength(0);
        expect([index.expire(100), index.reach().count]).toEqual([["c"], 0]);
    });
    it("never lets saved messages replace newer ones or bring back deleted ones", () => {
        const index = filled(entry("edited", { id: "1" }));
        index.remove("c", "2");
        index.restore([
            entry("before the edit", { id: "1" }),
            entry("deleted", { id: "2" }),
            entry("kept", { id: "3" }),
        ]);
        expect(index.in("c").map((e) => e.text)).toEqual(["edited", "kept"]);
    });
    it("says when there are more results than it shows, and how far back it reaches", () => {
        const index = filled(...Array.from({ length: 150 }, (_, i) => entry("again", { at: 1000 + i })));
        const { hits, more } = index.find("again");
        expect([hits.length, more, hits[0]?.at, index.reach()]).toEqual([100, true, 1149, { count: 150, since: 1000 }]);
    });
    it("answers in under 200 ms across 100,000 messages", () => {
        const words = "van table blue Tuesday café message later perhaps keys garden".split(" ");
        const index = new SearchIndex();
        for (let i = 0; i < 100_000; i++) {
            index.put(entry(Array.from({ length: 14 }, (_, k) => words[(i * 7 + k * k) % 10]).join(" "), { at: i }));
        }
        for (const query of ["garden table", "nowhere", "a"]) {
            const start = performance.now();
            index.find(query);
            expect(performance.now() - start).toBeLessThan(200);
        }
        const start = performance.now();
        index.find("nowhere", { narrow: { sender: "silva", mine: false, from: 1, before: 1e6 } });
        expect(performance.now() - start).toBeLessThan(200);
        const again = performance.now();
        index.find("", { chats: new Set(["c"]), narrow: { chosen: true } });
        expect(performance.now() - again).toBeLessThan(200);
    });
});

describe("narrowing a search", () => {
    const find = (index: SearchIndex, narrow: Narrow, query = "") =>
        index.find(query, { narrow }).hits.map((h) => h.id);
    const index = filled(
        entry("the van", { id: "words", at: 10 }),
        entry("", { id: "photo", at: 20, kind: "image", mine: true, sender: "You" }),
        entry("van at https://van.example/a", { id: "link", at: 30, sender: "Zoë Ana", link: true }),
        entry("van.pdf", { id: "file", at: 40, kind: "file", sender: "Leif" }),
        entry("", { id: "gone", at: 45, kind: "voice", until: 50 }),
    );
    it("finds files without words, and nothing at all without words or a filter", () => {
        expect([find(index, { kinds: ["image"] }), find(index, {}), texts(index, "van")]).toEqual([
            ["photo"],
            [],
            ["van.pdf", "van at https://van.example/a", "the van"],
        ]);
    });
    it("takes any of the kinds, together with everything else", () => {
        expect(find(index, { kinds: ["image", "link", "file"] })).toEqual(["file", "link", "photo"]);
        expect(find(index, { kinds: ["link", "file"], sender: "leif" }, "van")).toEqual(["file"]);
        expect(find(index, { kinds: ["voice"] })).toEqual([]);
    });
    it("goes by who sent it, by any part of the name", () => {
        expect(find(index, { mine: true })).toEqual(["photo"]);
        expect(find(index, { mine: false }, "van")).toEqual(["file", "link", "words"]);
        expect(find(index, { sender: "ana zoe" })).toEqual(["link"]);
    });
    it("finds everything in the chats that the person chose, and nothing in chats they didn't choose", () => {
        const chats = new Set(["c"]);
        expect(index.find("", { chats, narrow: { chosen: true } }).hits.map((h) => h.id)).toEqual([
            "file",
            "link",
            "photo",
            "words",
        ]);
        expect([index.find("", { chats }).hits, index.find("", { chats, narrow: {} }).hits]).toEqual([[], []]);
        const many = filled(...Array.from({ length: 101 }, () => entry("x")));
        const { hits, more } = many.find("", { chats, narrow: { chosen: true } });
        expect([hits.length, more]).toEqual([100, true]);
    });
    it("counts the first moment and not the last", () => {
        expect(find(index, { from: 20, before: 40 })).toEqual(["link", "photo"]);
    });
    it("follows an edit that adds or drops a link, and keeps what kind of file it is", () => {
        const edited = filled(entry("plain", { id: "1", by: "a", kind: "image" }));
        const edit = { chatId: "c", id: "1", by: "a", text: "https://a.example/b", at: 2, edit: "e" };
        edited.edit(edit);
        expect(find(edited, { kinds: ["link"] })).toEqual(["1"]);
        edited.edit({ ...edit, text: "gone", at: 3, edit: "f" });
        expect([find(edited, { kinds: ["link"] }), find(edited, { kinds: ["image"] })]).toEqual([[], ["1"]]);
    });
});

describe("the words around a result", () => {
    const show = (text: string, query: string) =>
        snippet(text, query)
            .map((p) => (p.hit ? `[${p.text}]` : p.text))
            .join("");
    it("marks each match in the original spelling", () => {
        expect(show("Le café est là", "CAFE la")).toBe("Le [café] est [là]");
        expect(show("👍 ok then", "ok")).toBe("👍 [ok] then");
    });
    it("starts near the first match in a long message, and stays on one line", () => {
        const out = show(`${"word ".repeat(50)}needle\nafter`, "needle");
        expect(out.startsWith("…word")).toBe(true);
        expect(out).toContain("[needle] after");
        expect(out.length).toBeLessThan(80);
    });
    it("marks overlapping words once", () => {
        expect(show("garden", "gard arden")).toBe("[garden]");
    });
});
