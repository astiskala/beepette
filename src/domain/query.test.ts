import { describe, expect, it } from "vitest";
import { adjusted, combined, completed, readQuery, suggest, termsOf, type Place } from "./query.ts";

const places: Place[] = [
    { part: "network", id: "wa", names: ["WhatsApp"] },
    { part: "network", id: "gm", names: ["Google Messages"] },
    { part: "account", id: "w1", names: ["WhatsApp, Personal", "Personal"] },
    { part: "account", id: "w2", names: ["WhatsApp, Work", "Work"] },
    { part: "account", id: "t2", names: ["Telegram, Work", "Work"] },
];
const read = (query: string) => readQuery(query, places);
const typed = (query: string) => read(query).typed;

describe("words and phrases", () => {
    it("splits words as before, and keeps a phrase together", () => {
        expect(termsOf("  Zürich  Ferry ")).toEqual(["zurich", "ferry"]);
        expect(termsOf('is "Hotel   Reservation" ok')).toEqual(["is", "hotel reservation", "ok"]);
        expect(termsOf("“hotel reservation”")).toEqual(["hotel reservation"]);
    });
    it("reads a phrase that is still being typed, and marks inside words, as they are", () => {
        expect(termsOf('"hotel res')).toEqual(["hotel res"]);
        expect(termsOf('5" pipe')).toEqual(['5"', "pipe"]);
        expect(termsOf('"" "')).toEqual([]);
    });
});

describe("operators", () => {
    it("means the same as the filters", () => {
        expect(read('from:me has:file "hotel reservation" ferry')).toEqual({
            words: '"hotel reservation" ferry',
            typed: { by: "me", kinds: ["file"] },
        });
        expect(typed("network:whatsapp has:image has:link")).toEqual({ network: "wa", kinds: ["image", "link"] });
        expect(typed("is:group")).toEqual({ who: "groups" });
        expect(typed("IS:DM From:OTHERS")).toEqual({ who: "direct", by: "others" });
    });
    it("covers January from after the first until before the first of February", () => {
        expect(typed("after:2026-01-01 before:2026-02-01")).toEqual({ from: "2026-01-01", to: "2026-01-31" });
    });
    it("takes names with spaces in quotation marks, or without the spaces", () => {
        for (const q of ['network:"Google Messages"', "network:googlemessages", "network:“google messages”"]) {
            expect(typed(q)).toEqual({ network: "gm" });
        }
        expect(typed('account:"WhatsApp, Work"')).toEqual({ account: "w2" });
        expect(typed("account:personal")).toEqual({ account: "w1" });
        expect(typed('from:"Tala Pereira"')).toEqual({ sender: "Tala Pereira" });
        // Someone may be called that.
        expect(typed('from:"me"')).toEqual({ sender: "me" });
    });
    it("leaves in the words what it doesn't know, and what fits several", () => {
        for (const q of [
            "note:this",
            "has:cake",
            "after:soon",
            "after:2026-02-30",
            "network:",
            "from:",
            "account:work",
        ]) {
            expect(read(q)).toEqual({ words: q, typed: {} });
        }
        expect(read('"from:me"')).toEqual({ words: '"from:me"', typed: {} });
        expect(read("has:constructor is:toString").typed).toEqual({});
    });
    it("lets the last one win, also over what belongs with it", () => {
        expect(typed("from:me from:tala")).toEqual({ sender: "tala" });
        expect(typed("network:whatsapp account:personal")).toEqual({ account: "w1" });
        expect(combined({ network: "gm", from: "2026-01-01" }, { account: "w1" })).toEqual({
            account: "w1",
            from: "2026-01-01",
        });
    });
    it("survives anything", () => {
        for (const q of ['"', 'from:"', ":::", "has:has:image", 'from:"a"b"', "\\", "(", "is:\n", "“”„", "🙂:🙂"]) {
            expect(() => [read(q), termsOf(q), suggest(q, q.length, { places, names: [], now: 0 })]).not.toThrow();
        }
    });
});

describe("the controls beside the text", () => {
    it("takes out only the operators that the controls change", () => {
        const change = (query: string, set: object, next: object) => adjusted(query, set, next, places);
        expect(change("from:me ferry has:file", {}, { by: "me" })).toEqual({ query: "from:me ferry", filter: {} });
        expect(change("from:me ferry", {}, { sender: "tala" })).toEqual({
            query: "ferry",
            filter: { sender: "tala" },
        });
        expect(change("ferry  boat", {}, { network: "wa" })).toEqual({
            query: "ferry  boat",
            filter: { network: "wa" },
        });
        expect(change("has:file x", { kinds: ["image"] }, { kinds: ["file"] })).toEqual({
            query: "x",
            filter: { kinds: ["file"] },
        });
        expect(change("before:2026-02-01 is:dm x:y", { network: "wa" }, {})).toEqual({ query: "x:y", filter: {} });
    });
});

describe("suggestions", () => {
    const now = new Date(2026, 11, 27).getTime();
    const at = (query: string, cursor = query.length) =>
        suggest(query, cursor, { places, names: ["Tala Pereira", "Oskar"], now });
    const texts = (query: string) => at(query).list.map((s) => s.text);
    it("offers every operator before anything is typed, and one that is begun", () => {
        expect(texts("")).toEqual(["from:", "has:", "is:", "network:", "account:", "after:", "before:", '"']);
        expect(texts("ferry ha")).toEqual(["has:"]);
        expect(texts("ferry h")).toEqual([]);
        expect(texts("ferry ")).toEqual([]);
        const few = suggest("", 0, { places: places.slice(0, 2), names: [], now });
        expect(few.list.map((s) => s.text)).not.toContain("account:");
    });
    it("completes values, by what they mean too, and quotes those with spaces", () => {
        expect(texts("from:")).toEqual(["from:me", "from:others", 'from:"Tala Pereira"', "from:Oskar"]);
        expect(texts("from:per")).toEqual(['from:"Tala Pereira"']);
        expect(texts("has:pho")).toEqual(["has:image"]);
        expect(texts("network:goo")).toEqual(['network:"Google Messages"']);
        expect(texts("has:image")).toEqual([]);
        expect(texts("after:")).toEqual([
            "after:2026-12-27",
            "after:2026-12-20",
            "after:2026-12-01",
            "after:2026-01-01",
        ]);
    });
    it("tells an operator that means nothing yet from one that does", () => {
        expect([at("has:").unfinished, at("network:goo").unfinished]).toEqual([true, true]);
        expect([at("from:per").unfinished, at("ha").unfinished, at("").unfinished]).toEqual([false, false, false]);
    });
    it("completes in the middle of the text", () => {
        const query = "ferry has:vi boat";
        const suggested = at(query, 12);
        expect(completed(query, suggested, suggested.list[0]!)).toEqual({ query: "ferry has:video boat", cursor: 15 });
        expect(completed("ha", at("ha"), { text: "has:", says: "" })).toEqual({ query: "has:", cursor: 4 });
        expect(completed("", at(""), at("").list.at(-1)!).query).toBe('"');
        expect(completed("from:ta", at("from:ta"), at("from:ta").list[0]!).query).toBe('from:"Tala Pereira" ');
        expect(completed("has:v", at("has:v"), { text: "has:video", says: "" }).query).toBe("has:video ");
    });
});
