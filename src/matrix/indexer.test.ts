// @vitest-environment happy-dom
import * as sdk from "matrix-js-sdk";
import type { MatrixClient } from "matrix-js-sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Json } from "../beeper/formats.ts";
import { SearchIndex } from "../domain/search.ts";
import { Filling } from "./filling.ts";
import { Indexer } from "./indexer.ts";
import { deletedIn } from "./latest.ts";
import type { Change, Depth, SearchDesk } from "./messageIndex.ts";
import {
    bridged,
    CHAT,
    FRIEND,
    ME,
    people,
    raw,
    receive,
    state,
    STRANGER,
    testClient,
    testRoom,
    text,
} from "./testing.ts";

let client: MatrixClient;
let index: SearchIndex;
let saved: Record<string, Depth | null>;
let answer: () => Response;
let asked: string[];
let indexer: Indexer;
let filling: Filling;
let cleared: boolean;

const json = (body: unknown, status = 200) => Response.json(body, { status });
const desk: SearchDesk = {
    open: () => Promise.resolve({ ...saved } as Record<string, Depth>),
    change: (c: Change) => {
        if (c.wake) cleared = false;
        if (cleared) return;
        for (const id of c.forget) index.forget(id);
        for (const r of c.remove) index.remove(r.chatId, r.id);
        for (const e of c.put) index.put(e);
        for (const e of c.edit) index.edit(e);
        Object.assign(saved, c.depth);
    },
    find: (query, ids) =>
        Promise.resolve({
            ...index.find(query, ids && { chats: new Set(ids) }),
            count: index.reach(ids && new Set(ids)).count,
        }),
    activity: (query) => Promise.resolve(index.activity(query)),
    about: () => Promise.resolve({ ...index.reach(), bytes: 0, cleared }),
    oldest: () => Promise.resolve(index.oldest()),
    clear: () => {
        index = new SearchIndex();
        saved = {};
        cleared = true;
        return Promise.resolve();
    },
    flush: () => Promise.resolve(),
    close: () => Promise.resolve(),
};
const texts = () => index.in(CHAT).map((e) => e.text);
const edit = (sender: string, of: Json, body: string) =>
    text(sender, `* ${body}`, {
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
/** Starts afresh with what was saved, as after a reload. */
const restart = async () => {
    indexer = new Indexer(desk, client);
    filling = new Filling(indexer);
    await indexer.start();
};

beforeEach(async () => {
    index = new SearchIndex();
    saved = {};
    cleared = false;
    asked = [];
    answer = () => json({ chunk: [], start: "s" });
    client = testClient((input) => {
        const url = new URL(input instanceof Request ? input.url : input);
        asked.push(url.searchParams.get("from") ?? "");
        return Promise.resolve(answer());
    });
    await restart();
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
    it("takes no deletion that is hidden inside an encrypted message", async () => {
        const said = text(FRIEND, "kept");
        const room = await chatWith([said]);
        const hidden = new sdk.MatrixEvent(raw("m.room.redaction", FRIEND, { redacts: said.event_id }));
        hidden.makeEncrypted("m.room.encrypted", {}, "", "");
        await room.addLiveEvents([hidden], { addToState: false });
        await read();
        expect([texts(), deletedIn(room).size]).toEqual([["kept"], 0]);
    });
    it("keeps the words of an encrypted message when an unencrypted edit arrives", async () => {
        const [said, old] = [text(FRIEND, "kept"), text(FRIEND, "old")];
        const room = await chatWith([state("m.room.encryption", {}), said]);
        room.findEventById(String(said.event_id))?.makeEncrypted("m.room.encrypted", {}, "", "");
        await receive(room, [edit(FRIEND, said, "changed"), edit(FRIEND, old, "changed")]);
        await read();
        expect([texts(), index.waiting()]).toEqual([["kept"], []]);
    });
    it("marks what came unencrypted in an encrypted chat", async () => {
        await chatWith([state("m.room.encryption", {}), text(FRIEND, "open")]);
        await read();
        expect(index.in(CHAT)).toMatchObject([{ text: "open", unencrypted: true }]);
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
        ] as const) {
            room.findEventById(String(e.event_id))?.makeReplaced(new sdk.MatrixEvent(edit(FRIEND, e, words)));
        }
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
    it("forgets a chat the person left after the server skipped messages in it", async () => {
        await chatWith([text(FRIEND, "hi")]);
        await read();
        indexer.reset(CHAT);
        indexer.forget(CHAT);
        await settle();
        expect(texts()).toEqual([]);
    });
    it("forgets a chat that is left while the saved index still opens, and doesn't plan to read it", async () => {
        await chatWith([text(FRIEND, "hi")]);
        await read();
        saved = { [CHAT]: { from: "older", at: 5, pages: 1, goal: { at: 1, begun: false } } };
        indexer = new Indexer(desk, client);
        const starting = indexer.start();
        indexer.forget(CHAT);
        await starting;
        await settle();
        expect([texts(), indexer.goals.size]).toEqual([[], 0]);
    });
    it("indexes a chat again that the person came back to, and can forget it once more", async () => {
        const room = await chatWith([text(FRIEND, "hi")]);
        await read();
        indexer.forget(CHAT);
        await receive(room, [text(FRIEND, "back")]);
        await read();
        expect(texts()).toContain("back");
        indexer.forget(CHAT);
        await settle();
        expect(texts()).toEqual([]);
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
        await restart();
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
        await filling.fill([CHAT]);
        expect(saved[CHAT]?.pages).toBe(0);
        answer = () => json({ chunk: [text(FRIEND, "before")], start: "s", end: "more" });
        await filling.fill([CHAT]);
        await filling.fill([CHAT]);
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
        await filling.fill([CHAT]);
        expect([most, done]).toEqual([50, 180]);
    });
    it("unlocks loaded messages nobody has looked at, in chats that were filled before too", async () => {
        const clear = { type: "m.room.message", content: { msgtype: "m.text", body: "unlocked" } };
        const backend = { decryptEvent: () => Promise.resolve({ clearEvent: clear }) };
        vi.spyOn(client, "decryptEventIfNeeded").mockImplementation(async (e) => {
            if (e.shouldAttemptDecryption()) await e.attemptDecryption(backend as never);
        });
        saved = { [CHAT]: { from: null, at: 5, pages: 1, related: true } };
        await restart();
        await chatWith([raw("m.room.encrypted", FRIEND, { algorithm: "m.megolm.v1.aes-sha2" })]);
        await read();
        expect(texts()).toEqual([]);
        await filling.fill([CHAT]);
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

describe("what messages have to do with the person", () => {
    const query = { chatIds: [CHAT], part: "all" as const, most: 9, unread: [] };
    const replyTo = (of: Json) => ({ "m.relates_to": { "m.in_reply_to": { event_id: of.event_id } } });
    it("notes mentions and replies, also in messages that were edited", async () => {
        const mine = text(ME, "who cooks?");
        const named = text(FRIEND, "you do", { "m.mentions": { user_ids: [ME] } });
        const byName = text(FRIEND, "@Me you do");
        const answer = text(FRIEND, "not me", { ...replyTo(mine), "m.mentions": { user_ids: [ME] } });
        const later = text(FRIEND, "hm");
        const room = await chatWith([mine, named, byName, answer, later]);
        await read();
        const kinds = async () =>
            (await indexer.activity(query)).items.map((i) => [i.entry.text, i.mention, i.reply]).reverse();
        expect(await kinds()).toEqual([
            ["you do", true, false],
            ["not me", false, true],
        ]);
        const change = edit(FRIEND, later, "you");
        Object.assign((change.content as Json)["m.new_content"] as Json, { "m.mentions": { user_ids: [ME] } });
        room.findEventById(String(later.event_id))?.makeReplaced(new sdk.MatrixEvent(change));
        await receive(room, [text(FRIEND, "ok")]);
        await read();
        expect(await kinds()).toContainEqual(["you", true, false]);
    });
    it("keeps which thread a message is in, and knows when no reply is missing", async () => {
        const inThread = (root: unknown) => ({ "m.relates_to": { rel_type: "m.thread", event_id: root } });
        const mine = text(ME, "who cooks?");
        const room = await chatWith([mine, text(FRIEND, "me", inThread(mine.event_id)), text(FRIEND, "ok")]);
        await read();
        const threads = async () => await indexer.activity({ ...query, part: "threads" });
        expect(await threads()).toMatchObject({
            unsorted: 0,
            threads: [{ root: mine.event_id, first: { text: "who cooks?" }, count: 1, why: "started", complete: true }],
        });
        // The start of this one is further back.
        await receive(room, [text(ME, "sure", inThread("$older"))]);
        await read();
        const [older] = (await threads()).threads;
        expect(older).toMatchObject({ root: "$older", why: "replied" });
        expect(older).not.toHaveProperty("complete");
    });
    it("asks for nothing to find the threads of chats that were kept without them", async () => {
        saved = { [CHAT]: { from: null, at: 5, pages: 1, related: true } };
        await restart();
        const mine = text(ME, "who cooks?");
        await chatWith([mine]);
        await filling.fill([CHAT]);
        await settle();
        expect(asked).toEqual([]);
        expect(await indexer.activity({ ...query, part: "threads" })).toMatchObject({ unsorted: 1, pending: 0 });
        await filling.rebuild([CHAT]);
        await settle();
        expect(await indexer.activity({ ...query, part: "threads" })).toMatchObject({ unsorted: 0 });
    });
    it("reads chats again that were kept without that, and says how many are left", async () => {
        const old = text(FRIEND, "you do", { "m.mentions": { user_ids: [ME] } });
        saved = { [CHAT]: { from: "deep", at: 40, pages: 2 } };
        index.put({ chatId: CHAT, id: String(old.event_id), at: 50, sender: "Dana", by: FRIEND, text: "you do" });
        await restart();
        await chatWith([text(FRIEND, "now")]);
        await read();
        expect(await indexer.activity(query)).toMatchObject({ items: [], pending: 1, whole: false });
        // What is kept stays until the server has answered.
        expect(texts()).toContain("you do");
        answer = () => json({ chunk: [{ ...old, origin_server_ts: 40 }], start: "older" });
        await filling.fill([CHAT]);
        expect(await indexer.activity(query)).toMatchObject({ counts: { mentions: 1 }, pending: 0, whole: true });
        expect(saved[CHAT]).toMatchObject({ related: true });
        await restart();
        expect(indexer.goals.size).toBe(0);
    });
});

describe("what is new in activity", () => {
    const names = { "m.mentions": { user_ids: [ME] } };
    const fresh = async (unread = [CHAT]) => {
        const { items } = await indexer.activity({ chatIds: [CHAT], part: "all", most: 9, unread });
        return items.map((i) => [i.entry.text, i.fresh]);
    };
    const count = (room: sdk.Room, n: number) => {
        room.setUnreadNotificationCount(sdk.NotificationCountType.Total, n);
    };
    it("doesn't make up for messages the index lacks with older ones", async () => {
        const seen = text(FRIEND, "seen", names);
        const locked = raw("m.room.encrypted", FRIEND, { algorithm: "m.megolm.v1.aes-sha2" });
        const timed = text(FRIEND, "timed", { "com.beeper.disappearing_timer": { type: "after_send", timer: 1 } });
        const deleted = text(FRIEND, "deleted", names);
        const room = await chatWith([seen, locked, timed, deleted]);
        count(room, 3);
        room.findEventById(String(deleted.event_id))?.makeRedacted(
            new sdk.MatrixEvent(raw("m.room.redaction", FRIEND, {}, { redacts: deleted.event_id })),
            room,
        );
        await read();
        expect(await fresh()).toEqual([["seen", false]]);
        count(room, 4);
        expect(await fresh()).toEqual([["seen", true]]);
        // Shown as read here already, before the server says so.
        expect(await fresh([])).toEqual([["seen", false]]);
    });
    it("knows of the unread messages it read before the loaded ones, but not after a gap", async () => {
        const [read1, new1, new2] = [text(FRIEND, "1", names), text(FRIEND, "2", names), text(FRIEND, "3", names)];
        const room = await chatWith([new2]);
        count(room, 2);
        await read();
        answer = () => json({ chunk: [new1, read1], start: "older" });
        await indexer.further([CHAT], 1);
        expect(await fresh()).toEqual([
            ["3", true],
            ["2", true],
            ["1", false],
        ]);
        indexer.reset(CHAT);
        expect(await fresh()).toEqual([
            ["3", true],
            ["2", false],
            ["1", false],
        ]);
    });
    it("stays right while the index is built again", async () => {
        const seen = text(FRIEND, "seen", names);
        const room = await chatWith([text(FRIEND, "a"), text(FRIEND, "b")], "older");
        count(room, 2);
        await read();
        await indexer.clear();
        indexer.wake([]);
        index.put({ chatId: CHAT, id: String(seen.event_id), at: 1, sender: "Dana", text: "seen", names: "surely" });
        expect(await fresh()).toEqual([["seen", false]]);
    });
});

describe("rebuilding and clearing", () => {
    /** A chat whose older messages come on numbered pages, the newest first, and the last leads nowhere. */
    const older = (...pages: Json[][]) => {
        answer = () => {
            const n = asked.at(-1) === "older" ? 0 : Number(asked.at(-1));
            return json({ chunk: pages[n] ?? [], start: "s", ...(n + 1 < pages.length ? { end: String(n + 1) } : {}) });
        };
    };
    const reachBack = async () => {
        const [a, b, c] = [text(FRIEND, "oldest"), text(FRIEND, "older"), text(FRIEND, "now")];
        const room = await chatWith([c]);
        older([b], [a]);
        await read();
        await indexer.further([CHAT], 2);
        expect(texts().sort()).toEqual(["now", "older", "oldest"]);
        asked = [];
        return room;
    };

    it("reads each chat afresh as far back as before, and drops what isn't there any more", async () => {
        await reachBack();
        index.put({ chatId: CHAT, id: "$ghost", at: 1, sender: "Dana", text: "ghost" });
        await filling.rebuild([CHAT]);
        await settle();
        expect(texts().sort()).toEqual(["now", "older", "oldest"]);
        expect(asked).toEqual(["older", "1"]);
        expect(saved[CHAT]).not.toHaveProperty("goal");
        expect([saved[CHAT]?.from, filling.unfinished, filling.progress]).toEqual([null, false, undefined]);
    });
    it("reads back to the oldest message it has, also from before a gap", async () => {
        await reachBack();
        indexer.reset(CHAT);
        await receive(client.getRoom(CHAT)!, [text(FRIEND, "after the gap")]);
        await read();
        expect(saved[CHAT]?.from).toBe("older");
        await filling.rebuild([]);
        await settle();
        expect(texts().sort()).toEqual(["after the gap", "now", "older", "oldest"]);
        expect(saved[CHAT]?.from).toBeNull();
    });
    it("drops nothing without a connection", async () => {
        await reachBack();
        answer = () => json({ errcode: "M_UNKNOWN" }, 500);
        await expect(filling.rebuild([])).rejects.toThrow();
        await settle();
        expect([texts().length, filling.unfinished]).toEqual([3, true]);
    });
    it("goes on after a reload where it was interrupted", async () => {
        await reachBack();
        const whole = answer;
        answer = () => (asked.at(-1) === "older" ? whole() : json({ errcode: "M_UNKNOWN" }, 500));
        await expect(filling.rebuild([])).rejects.toThrow();
        await settle();
        expect(filling.unfinished).toBe(true);
        expect(saved[CHAT]).toMatchObject({ goal: { at: 0, begun: true }, from: "1" });
        const activity = () => indexer.activity({ chatIds: [CHAT], part: "all", most: 0, unread: [] });
        expect(await activity()).toMatchObject({ pending: 1, whole: false });
        asked = [];
        answer = whole;
        await restart();
        expect(filling.unfinished).toBe(true);
        await filling.fill([]);
        await settle();
        expect(asked).toEqual(["1"]);
        expect(texts().sort()).toEqual(["now", "older", "oldest"]);
        expect(saved[CHAT]).not.toHaveProperty("goal");
        expect(await activity()).toMatchObject({ pending: 0, whole: true });
    });
    it("keeps a chat as it was until its turn comes, and when it is stopped", async () => {
        await reachBack();
        const room = await testRoom(client, [...people(), text(FRIEND, "elsewhere")], "!first:s");
        room.getLiveTimeline().setPaginationToken("older", sdk.EventTimeline.BACKWARDS);
        indexer.read("!first:s");
        await settle();
        saved["!first:s"] = { from: null, at: 1, pages: 1, related: true };
        await restart();
        answer = () => json({ errcode: "M_LIMIT_EXCEEDED", retry_after_ms: 60_000 }, 429);
        const rebuilt = filling.rebuild(["!first:s"]);
        await vi.waitFor(() => expect(asked).toHaveLength(1));
        expect(filling.progress).toEqual({ done: 0, total: 2 });
        expect(texts()).toHaveLength(3);
        await filling.stop();
        await rebuilt;
        await settle();
        expect(asked).toHaveLength(1);
        expect([filling.unfinished, filling.progress, texts().length]).toEqual([false, undefined, 3]);
        expect(saved[CHAT]).toEqual({
            from: null,
            at: expect.any(Number) as number,
            pages: 2,
            related: true,
            threaded: true,
        });
    });
    it("waits when the server wants a pause, and leaves a chat as it is that it refuses", async () => {
        await reachBack();
        const whole = answer;
        let busy = true;
        answer = () => {
            if (!busy) return whole();
            busy = false;
            return json({ errcode: "M_LIMIT_EXCEEDED", retry_after_ms: 10 }, 429);
        };
        await filling.rebuild([]);
        expect(asked).toEqual(["older", "older", "1"]);
        answer = () => json({ errcode: "M_FORBIDDEN" }, 403);
        await filling.rebuild([]);
        await settle();
        expect([texts().length, filling.unfinished, saved[CHAT]?.from]).toEqual([3, false, null]);
    });
    it("leaves out what was deleted or has disappeared since", async () => {
        const room = await reachBack();
        const gone = index.in(CHAT).find((e) => e.text === "older")?.id;
        const redacted = raw("m.room.message", FRIEND, {}, { event_id: gone, unsigned: { redacted_because: {} } });
        const timer = { "com.beeper.disappearing_timer": { type: "after_send", timer: 1 } };
        older([redacted], [text(FRIEND, "brief", { ...timer })]);
        await receive(room, [raw("m.room.redaction", FRIEND, { redacts: gone }, { redacts: gone })]);
        await filling.rebuild([]);
        await settle();
        expect(texts()).toEqual(["now"]);
    });
    it("keeps nothing after a clear, also after a reload, until it is woken", async () => {
        const room = await reachBack();
        await indexer.clear();
        await receive(room, [text(FRIEND, "new")]);
        await read();
        expect([texts(), saved, indexer.lockedCount()]).toEqual([[], {}, 0]);
        await restart();
        await read();
        expect([texts(), indexer.cleared]).toEqual([[], true]);
        indexer.wake([CHAT]);
        await filling.rebuild([CHAT]);
        await settle();
        expect(texts().sort()).toEqual(["new", "now", "older"]);
        expect([indexer.cleared, saved[CHAT]?.pages]).toEqual([false, 1]);
    });
});
