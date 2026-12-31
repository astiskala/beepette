import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Entry } from "../domain/findable.ts";
import { eraseAll, Records, Vault } from "../storage/vault.ts";
import { MessageIndex, noChange, type SearchDesk } from "./messageIndex.ts";
import { partOf } from "./parts.ts";
import { callDesk, serveDesk } from "./remoteDesk.ts";

let vault: Vault;
let desk: SearchDesk;
const entry = (id: string, text: string, o: Partial<Entry> = {}): Entry => ({
    chatId: "!a:s",
    id,
    at: Number(id),
    sender: "Ana",
    by: "@ana:s",
    text,
    ...o,
});
const depth = { from: "t", at: 1, pages: 1 };
const texts = async (query: string) => (await desk.find(query)).hits.map((h) => h.text);
const reopen = async () => {
    await desk.close();
    desk = new MessageIndex(await Records.join(vault.key));
    return desk.open();
};

beforeEach(async () => {
    vault = await Vault.open();
    desk = new MessageIndex(await Records.join(vault.key));
});
afterEach(async () => {
    await desk.close();
    vault.close();
    await eraseAll();
});

describe("the saved search index", () => {
    it("is there again after a reload, with how far back it reaches", async () => {
        await desk.open();
        desk.change({ ...noChange(), put: [entry("1", "the van")], depth: { "!a:s": depth } });
        expect(await reopen()).toEqual({ "!a:s": depth });
        expect(await desk.find("van")).toMatchObject({ hits: [{ id: "1" }], count: 1, more: false });
    });
    it("keeps edits, deletions and chats left after a reload", async () => {
        await desk.open();
        const b = entry("3", "one", { chatId: "!b:s" });
        desk.change({ ...noChange(), put: [entry("1", "one"), entry("2", "one"), b] });
        await reopen();
        desk.change({
            ...noChange(),
            put: [entry("1", "two")],
            remove: [{ chatId: "!a:s", id: "2" }],
            forget: ["!b:s"],
            depth: { "!b:s": null },
        });
        expect(await reopen()).toEqual({});
        expect([await texts("one"), await texts("two")]).toEqual([[], ["two"]]);
    });
    it("doesn't lose saved messages when new ones arrive before they have loaded", async () => {
        await desk.open();
        desk.change({ ...noChange(), put: [entry("1", "old")] });
        await desk.close();
        desk = new MessageIndex(await Records.join(vault.key));
        const opening = desk.open();
        desk.change({ ...noChange(), put: [entry("2", "new")] });
        await opening;
        await reopen();
        expect([await texts("old"), await texts("new")]).toEqual([["old"], ["new"]]);
    });
    it("keeps the saved messages of a chat that starts afresh before they have loaded", async () => {
        await desk.open();
        desk.change({ ...noChange(), put: [entry("1", "old")], depth: { "!a:s": depth } });
        await desk.close();
        desk = new MessageIndex(await Records.join(vault.key));
        const opening = desk.open();
        desk.change({ ...noChange(), depth: { "!a:s": null } });
        expect(await opening).toEqual({});
        expect(await texts("old")).toEqual(["old"]);
        expect(await reopen()).toEqual({});
        expect(await texts("old")).toEqual(["old"]);
    });
    it("drops a chat that is left before the saved messages have loaded, on disk too", async () => {
        await desk.open();
        desk.change({ ...noChange(), put: [entry("1", "old")], depth: { "!a:s": depth } });
        await desk.close();
        desk = new MessageIndex(await Records.join(vault.key));
        const opening = desk.open();
        desk.change({ ...noChange(), forget: ["!a:s"] });
        expect(await opening).toEqual({});
        await reopen();
        const records = await Records.join(vault.key);
        expect(await records.get(`index ${partOf("!a:s")}`)).toEqual([]);
        records.close();
    });
    it("deletes a disappearing message from disk once its time is up", async () => {
        await desk.open();
        desk.change({ ...noChange(), put: [entry("1", "secret", { until: Date.now() + 40 }), entry("2", "plain")] });
        await reopen();
        await new Promise((r) => setTimeout(r, 60));
        await reopen();
        await reopen();
        expect((await desk.find("")).count).toBe(1);
    });
    it("knows after a reload that a message was edited, but saves no words before the message is read", async () => {
        await desk.open();
        const change = { chatId: "!a:s", id: "1", by: "@ana:s", text: "new", at: 9, edit: "$e" };
        desk.change({ ...noChange(), edit: [change, { ...change, by: "@eve:s", text: "fake", at: 10 }] });
        await reopen();
        const records = await Records.join(vault.key);
        expect(await records.get("index edits")).toMatchObject([{ edit: "$e", text: "" }, { text: "" }]);
        records.close();
        desk.change({ ...noChange(), put: [entry("1", "old")] });
        await reopen();
        expect([await texts("old"), await texts("new"), await texts("fake")]).toEqual([[], [], []]);
        desk.change({ ...noChange(), edit: [change] });
        expect(await texts("new")).toEqual(["new"]);
    });
    it("doesn't claim to cover a chat with an edit whose words it left out, or whose messages are missing", async () => {
        await desk.open();
        const change = { chatId: "!a:s", id: "1", by: "@ana:s", text: "new", at: 9, edit: "$e" };
        desk.change({ ...noChange(), edit: [change], depth: { "!a:s": depth, "!b:s": depth } });
        expect(await reopen()).toEqual({ "!b:s": depth });
        desk.change({ ...noChange(), put: [entry("3", "one", { chatId: "!b:s" })] });
        await desk.close();
        const records = await Records.join(vault.key);
        await records.put(Object.fromEntries(Array.from({ length: 64 }, (_, i) => [`index ${i}`, undefined])));
        records.close();
        desk = new MessageIndex(await Records.join(vault.key));
        expect(await desk.open()).toEqual({});
    });
    it("doesn't claim to reach what was lost, or what was saved without its author", async () => {
        await desk.open();
        const before = entry("1", "one");
        delete before.by;
        desk.change({ ...noChange(), put: [before], depth: { "!a:s": depth } });
        expect(await reopen()).toEqual({});
        desk.change({ ...noChange(), put: [entry("1", "one")], depth: { "!a:s": depth } });
        await desk.close();
        const records = await Records.join(vault.key);
        const get = records.get.bind(records);
        records.get = <T>(name: string) =>
            /^index \d/.test(name) ? Promise.reject(new Error("damaged")) : get<T>(name);
        desk = new MessageIndex(records);
        expect(await desk.open()).toEqual({});
    });
    it("completes what was saved before it knew of files, and has the chats read again", async () => {
        const records = await Records.join(vault.key);
        const part = `index ${partOf("!a:s")}`;
        const old = [entry("1", "https://a.example/b", { sender: "You" }), entry("2", "plain")];
        await records.put({ [part]: old, "index edits": [], "index depth": { "!a:s": depth } });
        await desk.close();
        desk = new MessageIndex(await Records.join(vault.key));
        expect(await desk.open()).toEqual({});
        expect((await desk.find("", undefined, { mine: true, kinds: ["link"] })).hits).toHaveLength(1);
        desk.change({ ...noChange(), depth: { "!a:s": depth } });
        expect(await reopen()).toEqual({ "!a:s": depth });
        expect((await desk.find("", undefined, { mine: true })).hits).toHaveLength(1);
        expect((await desk.find("plain", undefined, { mine: false })).hits).toHaveLength(1);
        expect(await records.get("index depth")).toBeUndefined();
        records.close();
    });
    it("clears itself and nothing else, and stays empty after a reload until it is woken", async () => {
        await desk.open();
        const other = await Records.join(vault.key);
        await other.put({ drafts: { a: "draft" }, outbox: [1], snapshot: { chats: [] } });
        const lots = Array.from({ length: 80 }, (_, i) => entry(String(i + 1), "the van", { chatId: `!${i}:s` }));
        const edit = { chatId: "!z:s", id: "1", by: "@ana:s", text: "new", at: 9, edit: "$e" };
        desk.change({ ...noChange(), put: lots, edit: [edit], depth: { "!1:s": depth } });
        await desk.flush();
        expect(await desk.about()).toMatchObject({ count: 80, since: 1, cleared: false });
        expect((await desk.about()).bytes).toBeGreaterThan(5000);
        desk.change({ ...noChange(), put: [entry("99", "the van")] });
        await desk.clear();
        expect(await desk.about()).toMatchObject({ count: 0, cleared: true });
        desk.change({ ...noChange(), put: [entry("100", "the van")], depth: { "!a:s": depth } });
        await desk.flush();
        expect(await desk.open()).toEqual({});
        expect([await other.get("index reach"), await other.get("index edits")]).toEqual([undefined, undefined]);
        expect(await other.get(`index ${partOf("!1:s")}`)).toBeUndefined();
        expect([await other.get("drafts"), await other.get("outbox")]).toEqual([{ a: "draft" }, [1]]);
        other.close();
        expect(await reopen()).toEqual({});
        desk.change({ ...noChange(), put: [entry("101", "the van")] });
        expect(await texts("van")).toEqual([]);
        desk.change({ ...noChange(), wake: true, put: [entry("102", "the van")], depth: { "!a:s": depth } });
        expect(await reopen()).toEqual({ "!a:s": depth });
        expect([await texts("van"), (await desk.about()).cleared]).toEqual([["the van"], false]);
    });
    it("takes nothing in that arrives before it knows that it was cleared", async () => {
        await desk.clear();
        await desk.close();
        desk = new MessageIndex(await Records.join(vault.key));
        desk.change({ ...noChange(), put: [entry("1", "early")] });
        expect(await texts("early")).toEqual([]);
        await reopen();
        expect((await desk.about()).count).toBe(0);
    });
    it("keeps everything if clearing fails", async () => {
        const records = await Records.join(vault.key);
        desk = new MessageIndex(records);
        desk.change({ ...noChange(), put: [entry("1", "the van")] });
        await desk.flush();
        const put = records.put.bind(records);
        records.put = () => Promise.reject(new Error("full"));
        await expect(desk.clear()).rejects.toThrow("full");
        records.put = put;
        desk.change({ ...noChange(), put: [entry("2", "the van")] });
        await reopen();
        expect(await texts("van")).toHaveLength(2);
    });
    it("never names a chat in the clear", async () => {
        await desk.open();
        desk.change({ ...noChange(), put: [entry("1", "x")] });
        await desk.flush();
        const db = await new Promise<IDBDatabase>((resolve) => {
            const r = indexedDB.open("beepette");
            r.onsuccess = () => resolve(r.result);
        });
        const keys = await new Promise<IDBValidKey[]>((resolve) => {
            const r = db.transaction("records").objectStore("records").getAllKeys();
            r.onsuccess = () => resolve(r.result);
        });
        db.close();
        const names = JSON.stringify(keys);
        expect(names).toMatch(/index \d+/);
        expect(names).not.toContain("!a:s");
    });
});

describe("the index in a worker", () => {
    it("answers over a message port, and passes failures on", async () => {
        const { port1, port2 } = new MessageChannel();
        serveDesk(port1, () => Promise.resolve(desk));
        const far = callDesk(port2);
        await far.open();
        far.change({ ...noChange(), put: [entry("1", "the van")] });
        expect((await far.find("van", ["!a:s"])).hits).toHaveLength(1);
        expect((await far.find("van", ["!b:s"])).hits).toHaveLength(0);
        expect((await far.find("van", ["!a:s"], { mine: true })).hits).toHaveLength(0);
        expect((await far.about()).count).toBe(1);
        await far.clear();
        expect(await far.about()).toMatchObject({ count: 0, cleared: true });
        await far.close();
        port1.close();
        const broken = new MessageChannel();
        serveDesk(broken.port1, () => Promise.reject(new Error("no storage")));
        await expect(callDesk(broken.port2).open()).rejects.toThrow("Search isn't available");
        broken.port1.close();
    });
    it("turns down searches, waiting and new, when the worker can't start", async () => {
        const { port1, port2 } = new MessageChannel();
        const broken = new AbortController();
        const far = callDesk(port2, { broken: broken.signal });
        const waiting = Promise.allSettled([far.open(), far.find("van")]);
        broken.abort();
        const unavailable = { status: "rejected", reason: new Error("Search isn't available right now.") };
        expect(await waiting).toEqual([unavailable, unavailable]);
        await expect(far.find("van")).rejects.toThrow("Search isn't available");
        await expect(far.close()).rejects.toThrow("Search isn't available");
        port1.close();
    });
    it("doesn't hold up locking or signing out when the worker never answers", async () => {
        const { port1, port2 } = new MessageChannel();
        const silent = callDesk(port2, { patience: 20 });
        await expect(silent.flush()).rejects.toThrow("Search isn't available");
        await expect(silent.close()).rejects.toThrow("Search isn't available");
        port1.close();
    });
});
