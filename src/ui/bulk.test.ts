// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildConversations, type Conversation } from "../domain/inbox.ts";
import type { Chat, MergedChat } from "../domain/types.ts";
import type { Organise, Source } from "../source/source.ts";
import { bulkActions } from "./bulk.ts";
import { pickedOf, pickTo, startPicking, stopPicking, toggle, toggleAll, usePicking } from "./picking.ts";
import { useUi } from "./state.ts";

const dir = { networks: new Map(), accounts: new Map([["a", { id: "a", networkId: "n", label: "A" }]]) };
const chat = (id: string, o: Partial<Chat> = {}): Chat => ({
    id,
    name: id.toUpperCase(),
    group: false,
    participants: [],
    capabilities: {},
    preview: "",
    lastActivity: 1,
    archived: false,
    lowPriority: false,
    muted: false,
    unread: 0,
    markedUnread: false,
    mentions: 0,
    route: { state: "clear", accountId: "a" },
    ...o,
});

let chats: Chat[];
let asked: [string, Organise][];
/** What happens to each request. */
let answer: (id: string) => Promise<void>;
const source = {
    snapshot: () => ({ chats, changes: "on" }),
    organise: (id: string, change: Organise) => {
        asked.push([id, change]);
        return answer(id);
    },
} as unknown as Source;
const list = (merged: MergedChat[] = []): Conversation[] => buildConversations(chats, merged, dir);
const ids = () => [...(usePicking.getState().ids ?? ["not picking"])];
const run = (id: string, picked: Conversation[]) =>
    bulkActions(source, picked)
        .find((a) => a.id === id)
        ?.run();
const labels = (picked: Conversation[]) => bulkActions(source, picked).map((a) => a.label);
const settled = () => vi.waitFor(() => expect(usePicking.getState().busy).toBeUndefined());
const toast = () => useUi.getState().toast;

beforeEach(() => {
    chats = ["a", "b", "c", "d"].map((id) => chat(id));
    asked = [];
    answer = () => Promise.resolve();
    usePicking.setState({ ids: undefined, from: undefined, busy: undefined });
    useUi.setState({ toast: undefined, selected: undefined, readOnArchive: false, view: "inbox", filter: {} });
});

describe("picking chats", () => {
    it("opens none of them and asks for nothing", () => {
        toggle("a");
        toggle("b");
        toggle("a");
        expect(ids()).toEqual(["b"]);
        expect([useUi.getState().selected, asked]).toEqual([undefined, []]);
    });
    it("picks a range from the last one, which can shrink again", () => {
        toggle("a");
        toggle("c");
        pickTo(list(), "d", undefined);
        expect(ids()).toEqual(["a", "c", "d"]);
        pickTo(list(), "b", undefined);
        expect(ids()).toEqual(["a", "c", "b"]);
    });
    it("starts a range at the open chat, or else at the one that was clicked", () => {
        pickTo(list(), "c", "b");
        expect(ids()).toEqual(["b", "c"]);
        stopPicking();
        pickTo(list(), "c", "gone");
        expect(ids()).toEqual(["c"]);
    });
    it("picks all that the list shows, and then none", () => {
        toggle("a");
        toggleAll(list());
        expect(ids()).toEqual(["a", "b", "c", "d"]);
        toggleAll(list());
        expect(ids()).toEqual([]);
    });
    it("leaves out a chat that is no longer in the list", () => {
        toggleAll(list());
        expect(pickedOf(list().slice(1)).map((c) => c.id)).toEqual(["b", "c", "d"]);
    });
    it("ends when another list is shown", () => {
        for (const change of [{ view: "archive" }, { network: "n" }, { label: "l" }, { filter: {} }] as const) {
            startPicking();
            useUi.setState(change);
            expect(usePicking.getState().ids).toBeUndefined();
        }
    });
});

describe("changing the picked chats", () => {
    it("offers what brings them all to the same state, and leaves out those that are there", async () => {
        chats = [chat("a", { muted: true, unread: 2 }), chat("b"), chat("c")];
        expect(labels(list())).toEqual(["Archive", "Mark as read", "Mute", "Low priority"]);
        run("mute", list());
        await settled();
        expect(asked).toEqual([
            ["b", { muted: true }],
            ["c", { muted: true }],
        ]);
        expect(toast()?.text).toBe("Muted 2 chats");
    });
    it("offers the opposite once they are all that way", () => {
        chats = [chat("a", { archived: true, muted: true, lowPriority: true })];
        expect(labels(list())).toEqual(["Move to inbox", "Mark as unread", "Unmute", "Not low priority"]);
    });
    it("archives as a chat's own menu does: pins go, and chats are read only if the person wants that", async () => {
        chats = [chat("a", { unread: 1 }), chat("b", { pinOrder: 1 })];
        run("archive", list());
        await settled();
        useUi.setState({ readOnArchive: true });
        run("archive", list());
        await settled();
        expect(asked).toEqual([
            ["a", { archived: true }],
            ["b", { archived: true, pinned: false }],
            ["a", { archived: true, markedUnread: false }],
            ["b", { archived: true, pinned: false }],
        ]);
        asked = [];
        toast()?.undo?.();
        await settled();
        expect(asked).toEqual([
            ["a", { archived: false, markedUnread: true }],
            ["b", { archived: false, pinned: true }],
        ]);
    });
    it("changes every chat of a merged one", async () => {
        run("low", list([{ id: "m", name: "Merged", chatIds: ["a", "b"] }]).slice(0, 1));
        await settled();
        expect(asked.map(([id]) => id).sort()).toEqual(["a", "b"]);
        expect(toast()?.text).toBe("Moved Merged to low priority");
    });
    it("closes the open chat when it is archived", async () => {
        useUi.setState({ selected: "a" });
        run("mute", list());
        await settled();
        expect(useUi.getState().selected).toBe("a");
        run("archive", list());
        expect(useUi.getState().selected).toBeUndefined();
        await settled();
    });
    it("changes a few at a time, says how far it is, and lets nothing else be picked", async () => {
        chats = Array.from({ length: 10 }, (_, i) => chat(`c${i}`));
        const waiting: (() => void)[] = [];
        answer = () => new Promise((done) => waiting.push(done));
        toggleAll(list());
        run("mute", list());
        await vi.waitFor(() => expect(asked).toHaveLength(4));
        toggle("c0");
        run("archive", list());
        expect([ids().length, asked.length]).toEqual([10, 4]);
        waiting.shift()?.();
        await vi.waitFor(() => expect(asked).toHaveLength(5));
        expect(usePicking.getState().busy).toEqual({ doing: "Muting", done: 1, all: 10 });
        while (usePicking.getState().busy) {
            waiting.shift()?.();
            await Promise.resolve();
        }
        expect(usePicking.getState().ids).toBeUndefined();
    });
    it("names those that failed, keeps them picked, and tries only them again", async () => {
        answer = (id) => (id === "b" ? Promise.reject(new Error("Beeper said no.")) : Promise.resolve());
        toggleAll(list());
        run("mute", list());
        await settled();
        expect(toast()?.text).toBe("Muted 3 chats, but couldn't finish with B. Beeper said no.");
        expect(ids()).toEqual(["b"]);
        asked = [];
        answer = () => Promise.resolve();
        toast()?.again?.();
        await settled();
        expect(asked).toEqual([["b", { muted: true }]]);
        expect(toast()?.text).toBe("Muted B");
    });
    it("tries only the missing chat of a merged one again", async () => {
        answer = (id) => (id === "a" ? Promise.reject(new Error("No.")) : Promise.resolve());
        run("mute", list([{ id: "m", name: "Merged", chatIds: ["a", "b"] }]).slice(0, 1));
        await settled();
        expect(toast()?.text).toBe("Couldn't finish with Merged. No.");
        asked = [];
        toast()?.again?.();
        await settled();
        expect(asked.map(([id]) => id)).toEqual(["a"]);
    });
    it("neither reads nor archives a chat where something arrived while it waited", async () => {
        chats = Array.from({ length: 5 }, (_, i) => chat(`c${i}`, { unread: 1 }));
        const waiting: (() => void)[] = [];
        answer = () => new Promise((done) => waiting.push(done));
        run("unread", list());
        await vi.waitFor(() => expect(asked).toHaveLength(4));
        chats = chats.map((c) => (c.id === "c4" ? { ...c, lastActivity: 9 } : c));
        for (const done of waiting) done();
        await settled();
        expect(asked).toHaveLength(4);
        expect(toast()?.text).toBe("Marked 4 chats as read, but couldn't finish with C4. Something new arrived there.");
    });
});
