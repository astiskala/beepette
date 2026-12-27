// @vitest-environment happy-dom
import * as sdk from "matrix-js-sdk";
import type { MatrixClient } from "matrix-js-sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Json } from "../beeper/formats.ts";
import { SearchIndex } from "../domain/search.ts";
import { Indexer } from "./indexer.ts";
import type { Change, Depth, SearchDesk } from "./messageIndex.ts";
import { bridged, CHAT, FRIEND, ME, people, raw, receive, STRANGER, testClient, testRoom, text } from "./testing.ts";

let client: MatrixClient;
let index: SearchIndex;
let saved: Record<string, Depth | null>;
let answer: () => Response;
let asked: string[];
let indexer: Indexer;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const desk: SearchDesk = {
    open: () => Promise.resolve(saved as Record<string, Depth>),
    change: (c: Change) => {
        c.forget.forEach((id) => index.forget(id));
        c.remove.forEach((r) => index.remove(r.chatId, r.id));
        c.put.forEach((e) => index.put(e));
        c.edit.forEach((e) => index.edit(e));
        Object.assign(saved, c.depth);
    },
    find: (query, ids) =>
        Promise.resolve({
            ...index.find(query, ids && { chats: new Set(ids) }),
            count: index.reach(ids && new Set(ids)).count,
        }),
    flush: () => Promise.resolve(),
    close: () => Promise.resolve(),
};
const texts = () => index.in(CHAT).map((e) => e.text);
const edit = (sender: string, of: Json, body: string) =>
    text(sender, "* " + body, {
        "m.new_content": { msgtype: "m.text", body },
        "m.relates_to": { rel_type: "m.replace", event_id: of.event_id },
    });
const chatWith = async (events: Json[], from: string | null = "older") => {
    const room = await testRoom(client, [...people(), bridged(), ...events]);
    room.getLiveTimeline().setPaginationToken(from, sdk.EventTimeline.BACKWARDS);
    return room;
};
const settle = () => new Promise((r) => setTimeout(r, 20));
const read = async () => {
    indexer.read(CHAT);
    await settle();
};

beforeEach(async () => {
    index = new SearchIndex();
    saved = {};
    asked = [];
    answer = () => json({ chunk: [], start: "s" });
    client = testClient((input) => {
        const url = new URL(input instanceof Request ? input.url : input);
        asked.push(url.searchParams.get("from") ?? "");
        return Promise.resolve(answer());
    });
    indexer = new Indexer(desk, client);
    await indexer.start();
});

describe("feeding the index", () => {
    it("takes messages, and follows edits and deletions", async () => {
        const [a, b] = [text(FRIEND, "first"), text(FRIEND, "second")];
        const room = await chatWith([a, b, raw("m.reaction", FRIEND, {})]);
        await read();
        expect(texts()).toEqual(["first", "second"]);
        expect(index.in(CHAT)[0]).toMatchObject({ sender: "Dana Reyes", at: a.origin_server_ts });
        room.findEventById(String(a.event_id))?.makeReplaced(new sdk.MatrixEvent(edit(FRIEND, a, "changed")));
        await receive(room, [raw("m.room.redaction", FRIEND, { redacts: b.event_id }, { redacts: b.event_id })]);
        await read();
        expect(texts()).toEqual(["changed"]);
    });
    it("deletes a message that isn't loaded any more", async () => {
        index.put({ chatId: CHAT, id: "$old", at: 1, sender: "Dana", text: "from last month" });
        await chatWith([raw("m.room.redaction", FRIEND, { redacts: "$old" }, { redacts: "$old" })]);
        await read();
        expect(texts()).toEqual([]);
    });
    it("keeps a disappearing message until its time, and leaves out one without a known time", async () => {
        const timed = (body: string, timer: Json) => text(FRIEND, body, { "com.beeper.disappearing_timer": timer });
        await chatWith([
            timed("a", { type: "after_send", timer: 1e15 }),
            timed("b", { type: "after_read", timer: 1000 }),
        ]);
        await read();
        expect(index.in(CHAT)).toMatchObject([{ text: "a", until: expect.any(Number) as number }]);
        expect(texts()).toEqual(["a"]);
    });
    it("keeps the end of a disappearing message whose edit doesn't repeat it", async () => {
        const until = 1e15;
        const a = text(FRIEND, "a", { "com.beeper.disappearing_timer": { type: "after_send", timer: until } });
        const b = text(FRIEND, "b", { "com.beeper.disappearing_timer": { type: "after_read", timer: 1000 } });
        const room = await chatWith([a, b]);
        for (const [e, words] of [
            [a, "a2"],
            [b, "b2"],
        ] as const)
            room.findEventById(String(e.event_id))?.makeReplaced(new sdk.MatrixEvent(edit(FRIEND, e, words)));
        await read();
        expect(index.in(CHAT)).toMatchObject([{ text: "a2", until: Number(a.origin_server_ts) + until }]);
        expect(texts()).toEqual(["a2"]);
    });
    it("finds an edit's words, not the old ones, when the original isn't loaded", async () => {
        const old = text(FRIEND, "at six");
        index.put({ chatId: CHAT, id: String(old.event_id), at: 1, sender: "Dana", by: FRIEND, text: "at six" });
        await chatWith([edit(FRIEND, old, "at seven"), edit(STRANGER, old, "never")]);
        await read();
        expect(texts()).toEqual(["at seven"]);
    });
    it("keeps no words of an edit whose message is deleted, or disappears at a time that isn't known", async () => {
        const timer = (type: string, ms: number) => ({ "com.beeper.disappearing_timer": { type, timer: ms } });
        const [deleted, unknown, ended] = [
            text(FRIEND, "a"),
            text(FRIEND, "b", timer("after_read", 1000)),
            text(FRIEND, "c", timer("after_send", 1)),
        ];
        const elsewhere = edit(FRIEND, { event_id: "$elsewhere" }, "d2");
        Object.assign(elsewhere.content as Json, timer("after_send", 1e15));
        await chatWith([
            unknown,
            ended,
            raw("m.room.redaction", FRIEND, { redacts: deleted.event_id }, { redacts: deleted.event_id }),
            edit(FRIEND, deleted, "a2"),
            edit(FRIEND, unknown, "b2"),
            edit(FRIEND, ended, "c2"),
            elsewhere,
        ]);
        await read();
        expect([texts(), index.waiting()]).toEqual([[], []]);
    });
    it("goes by the edit's own timer while its message is locked", async () => {
        const locked = raw("m.room.encrypted", FRIEND, { algorithm: "m.megolm.v1.aes-sha2" });
        const change = edit(FRIEND, locked, "secret");
        Object.assign(change.content as Json, { "com.beeper.disappearing_timer": { type: "after_read", timer: 9 } });
        await chatWith([locked, change]);
        await read();
        expect(index.waiting()).toEqual([]);
    });
    it("lets go of an edit once its message turns out to be deleted or to disappear", async () => {
        const b = text(FRIEND, "b", { "com.beeper.disappearing_timer": { type: "after_read", timer: 1000 } });
        const a = { ...text(FRIEND, "a"), content: {}, unsigned: { redacted_because: { type: "m.room.redaction" } } };
        await chatWith([edit(FRIEND, a, "a2"), edit(FRIEND, b, "b2")]);
        await read();
        expect(index.waiting()).toHaveLength(2);
        answer = () => json({ chunk: [b, a], start: "older" });
        await indexer.further([CHAT], 1);
        await settle();
        expect([texts(), index.waiting()]).toEqual([[], []]);
    });
    it("goes back to nothing rather than to words that were taken back", async () => {
        const old = text(FRIEND, "at six");
        const change = edit(FRIEND, old, "at seven");
        index.put({ chatId: CHAT, id: String(old.event_id), at: 1, sender: "Dana", by: FRIEND, text: "at six" });
        const room = await chatWith([change]);
        await read();
        await receive(room, [
            raw("m.room.redaction", FRIEND, { redacts: change.event_id }, { redacts: change.event_id }),
        ]);
        await read();
        expect(texts()).toEqual([]);
    });
    it("forgets a chat the person left", async () => {
        await chatWith([text(FRIEND, "hi")]);
        await read();
        indexer.forget(CHAT);
        await settle();
        expect([texts(), saved]).toEqual([[], { [CHAT]: null }]);
    });
});

describe("reaching further back", () => {
    it("reads on from the oldest loaded message, and says when it has everything", async () => {
        const now = text(FRIEND, "now");
        await chatWith([now]);
        await read();
        expect(await indexer.find("now", [CHAT])).toMatchObject({ since: now.origin_server_ts, whole: false });
        const [old, older] = [text(FRIEND, "old", {}), text(FRIEND, "older", {})];
        const pages = [
            { chunk: [{ ...old, origin_server_ts: 50 }], start: "older", end: "p2" },
            { chunk: [{ ...older, origin_server_ts: 40 }], start: "p2" },
        ];
        answer = () => json(pages.shift());
        expect(await indexer.further([CHAT], 1)).toBe(true);
        expect(await indexer.find("old", [CHAT])).toMatchObject({ since: 50, whole: false, count: 2 });
        expect(await indexer.further([CHAT], 1)).toBe(false);
        expect(await indexer.find("old", [CHAT])).toMatchObject({ whole: true, count: 3 });
        expect(asked).toEqual(["older", "p2"]);
    });
    it("uses the newest edit in a page, but only from the message's own sender", async () => {
        await chatWith([text(FRIEND, "now")]);
        await read();
        const [a, b] = [text(FRIEND, "a"), text(FRIEND, "b")];
        const [a2, a3] = [edit(FRIEND, a, "a2"), edit(FRIEND, a, "a3")];
        answer = () => json({ chunk: [a3, a2, edit(ME, b, "fake"), b, a] });
        await indexer.further([CHAT], 1);
        expect(texts()).toEqual(["now", "b", "a3"]);
    });
    it("starts over after the server skipped messages, so it never claims what it hasn't read", async () => {
        saved = { [CHAT]: { from: "deep", at: 5, pages: 9 } };
        indexer = new Indexer(desk, client);
        await indexer.start();
        await chatWith([text(FRIEND, "now")], "gap");
        await read();
        expect(await indexer.find("x", [CHAT])).toMatchObject({ since: 5 });
        indexer.reset(CHAT);
        await read();
        expect(saved[CHAT]).toMatchObject({ from: "gap", pages: 0 });
    });
    it("fills each recent chat once, and stops when the server refuses", async () => {
        await chatWith([text(FRIEND, "now")]);
        await read();
        answer = () => json({ errcode: "M_UNKNOWN" }, 500);
        await indexer.fill([CHAT]);
        expect(saved[CHAT]?.pages).toBe(0);
        answer = () => json({ chunk: [text(FRIEND, "before")], start: "s", end: "more" });
        await indexer.fill([CHAT]);
        await indexer.fill([CHAT]);
        expect(texts()).toEqual(["now", "before"]);
        expect(asked).toHaveLength(2);
    });
    it("unlocks a long chat a few messages at a time", async () => {
        let [busy, most, done] = [0, 0, 0];
        vi.spyOn(client, "decryptEventIfNeeded").mockImplementation(async () => {
            most = Math.max(most, ++busy);
            await Promise.resolve();
            busy--;
            done++;
        });
        const locked = () => raw("m.room.encrypted", FRIEND, { algorithm: "m.megolm.v1.aes-sha2" });
        await chatWith(Array.from({ length: 180 }, locked));
        await indexer.fill([CHAT]);
        expect([most, done]).toEqual([50, 180]);
    });
    it("unlocks loaded messages nobody has looked at, in chats that were filled before too", async () => {
        const clear = { type: "m.room.message", content: { msgtype: "m.text", body: "unlocked" } };
        const backend = { decryptEvent: () => Promise.resolve({ clearEvent: clear }) };
        vi.spyOn(client, "decryptEventIfNeeded").mockImplementation(async (e) => {
            if (e.shouldAttemptDecryption()) await e.attemptDecryption(backend as never);
        });
        saved = { [CHAT]: { from: null, at: 5, pages: 1 } };
        indexer = new Indexer(desk, client);
        await indexer.start();
        await chatWith([raw("m.room.encrypted", FRIEND, { algorithm: "m.megolm.v1.aes-sha2" })]);
        await read();
        expect(texts()).toEqual([]);
        await indexer.fill([CHAT]);
        await settle();
        expect(texts()).toEqual(["unlocked"]);
        expect(asked).toEqual([]);
    });
    it("doesn't bring back a message that was deleted before its key arrived", async () => {
        const room = await chatWith([text(FRIEND, "now")]);
        await read();
        const secret = raw("m.room.encrypted", FRIEND, { algorithm: "m.megolm.v1.aes-sha2" });
        answer = () => json({ chunk: [secret], start: "s" });
        let late: sdk.MatrixEvent | undefined;
        const backend = { decryptEvent: () => Promise.reject(new Error("no key yet")) };
        vi.spyOn(client, "decryptEventIfNeeded").mockImplementation(async (e) => {
            if (!e.shouldAttemptDecryption()) return;
            late = e;
            await e.attemptDecryption(backend as never);
        });
        await indexer.further([CHAT], 1);
        const id = secret.event_id;
        await receive(room, [raw("m.room.redaction", FRIEND, { redacts: id }, { redacts: id })]);
        await read();
        const clearEvent = { type: "m.room.message", content: { msgtype: "m.text", body: "deleted words" } };
        await late?.attemptDecryption({ decryptEvent: () => Promise.resolve({ clearEvent }) } as never);
        await settle();
        expect(late?.getContent().body).toBe("deleted words");
        expect(texts()).toEqual(["now"]);
    });
    it("saves what the person asked for right away, and doesn't mind when that fails", async () => {
        await chatWith([text(FRIEND, "now")]);
        await read();
        const flush = vi.spyOn(desk, "flush").mockImplementation(() => {
            expect(texts()).toEqual(["now", "before"]);
            return Promise.reject(new Error("full"));
        });
        answer = () => json({ chunk: [text(FRIEND, "before")], start: "s" });
        expect(await indexer.further([CHAT], 1)).toBe(false);
        expect(flush).toHaveBeenCalledOnce();
        flush.mockRestore();
    });
    it("says so when looking further back fails", async () => {
        await chatWith([text(FRIEND, "now")]);
        await read();
        answer = () => json({ errcode: "M_UNKNOWN" }, 500);
        await expect(indexer.further([CHAT], 1)).rejects.toThrow("Couldn't get older messages");
    });
});

describe("how far search reaches", () => {
    const pages = (...chunks: Json[][]) => {
        const left = chunks.map((chunk, i) => ({
            chunk,
            start: "s",
            ...(i < chunks.length - 1 ? { end: `p${i}` } : {}),
        }));
        answer = () => json(left.shift());
    };
    it("joins an edit with its original from an older page", async () => {
        const old = text(FRIEND, "at six");
        await chatWith([text(FRIEND, "now")]);
        await read();
        const [seven, eight] = [edit(FRIEND, old, "at seven"), edit(FRIEND, old, "at eight")];
        pages([eight, seven], [old]);
        await indexer.further([CHAT], 2);
        await settle();
        expect((await indexer.find("six", [CHAT])).hits).toEqual([]);
        expect((await indexer.find("eight", [CHAT])).hits).toMatchObject([{ id: old.event_id }]);
    });
    it("counts what couldn't be read, until its key arrives", async () => {
        const locked = raw("m.room.encrypted", FRIEND, { algorithm: "m.megolm.v1.aes-sha2", ciphertext: "x" });
        await chatWith([text(FRIEND, "now")]);
        await read();
        let kept: sdk.MatrixEvent | undefined;
        const crypto = { decryptEvent: () => Promise.reject(new Error("no key")) };
        vi.spyOn(client, "decryptEventIfNeeded").mockImplementation(async (e) => {
            if (!e.isEncrypted()) return;
            kept = e;
            await e.attemptDecryption(crypto as unknown as Parameters<typeof e.attemptDecryption>[0]);
        });
        pages([locked]);
        await indexer.further([CHAT], 1);
        await settle();
        expect(await indexer.find("x", [CHAT])).toMatchObject({ whole: true, locked: 1 });
        expect(await indexer.find("x")).toMatchObject({ whole: false, locked: 1 });
        expect(saved[CHAT]?.locked).toEqual([locked.event_id]);
        const clearEvent = { type: "m.room.message", content: { msgtype: "m.text", body: "found" } };
        crypto.decryptEvent = () => Promise.resolve({ clearEvent }) as never;
        await kept?.attemptDecryption(crypto as unknown as Parameters<typeof kept.attemptDecryption>[0], {
            isRetry: true,
        });
        await settle();
        expect(await indexer.find("found", [CHAT])).toMatchObject({ locked: 0, hits: [{ text: "found" }] });
    });
});
