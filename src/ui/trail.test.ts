// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildConversations } from "../domain/inbox.ts";
import type { Chat, MergedChat } from "../domain/types.ts";
import type * as Actions from "./actions.ts";
import type { Inbox } from "./data.ts";
import type * as State from "./state.ts";
import type * as Trail from "./trail.ts";

const dir = { networks: new Map(), accounts: new Map([["a", { id: "a", networkId: "n", label: "A" }]]) };
const chat = (id: string): Chat => ({
    ...{ id, name: id, group: false, participants: [], capabilities: {}, preview: "", lastActivity: 1 },
    ...{ archived: false, lowPriority: false, muted: false, unread: 3, markedUnread: false, mentions: 0 },
    route: { state: "clear", accountId: "a" },
});
/** The inbox with these chats, and perhaps some of them merged. */
function inbox(ids: string, merged: MergedChat[] = []): Inbox {
    const all = buildConversations(ids.split(" ").map(chat), merged, dir);
    return { dir, all, byId: new Map(all.map((c) => [c.id, c])), networks: [], labels: [], reminders: new Map() };
}

// What is remembered belongs to the page, so each test loads the modules afresh.
let trail: typeof Trail;
let useUi: typeof State.useUi;
let actions: typeof Actions;
beforeEach(async () => {
    vi.resetModules();
    trail = await import("./trail.ts");
    ({ useUi } = await import("./state.ts"));
    actions = await import("./actions.ts");
});
const here = () => useUi.getState().selected;
const go = (id: string | undefined) => useUi.setState({ selected: id, target: undefined });
/** Opens a chat at a message, as a search result does. */
const openAt = (id: string, message: string) => {
    const c = inbox(id).all[0];
    if (c) actions.openAt(c, { chatId: id, id: message });
};
const all = inbox("a b c d");

describe("going back and forward", () => {
    it("follows the order of the visits, and forgets what was ahead after a new one", () => {
        for (const id of ["a", "b", "c"]) go(id);
        expect([trail.travel(-1, all), here()]).toEqual([true, "b"]);
        expect([trail.travel(-1, all), here()]).toEqual([true, "a"]);
        expect([trail.travel(-1, all), here()]).toEqual([false, "a"]);
        expect([trail.travel(1, all), here()]).toEqual([true, "b"]);
        go("d");
        expect([trail.travel(1, all), here()]).toEqual([false, "d"]);
        trail.travel(-1, all);
        expect(here()).toBe("b");
    });
    it("leads back to a chat that was closed", () => {
        go("a");
        go("b");
        go(undefined);
        trail.travel(-1, all);
        expect(here()).toBe("b");
        trail.travel(-1, all);
        expect(here()).toBe("a");
    });
    it("passes over chats that are gone, and finds those that were merged since", () => {
        for (const id of ["a", "b", "c", "d"]) go(id);
        trail.travel(-1, inbox("a b d"));
        expect(here()).toBe("b");
        go("d");
        trail.travel(-1, inbox("a b d", [{ id: "m", name: "M", chatIds: ["a", "b"] }]));
        expect(here()).toBe("m");
    });
    it("doesn't stop at a chat that became part of the open one", () => {
        for (const id of ["c", "a", "b", "m"]) go(id);
        trail.travel(-1, inbox("a b c", [{ id: "m", name: "M", chatIds: ["a", "b"] }]));
        expect(here()).toBe("c");
    });
    it("keeps a limited number of places", () => {
        for (let i = 0; i < 300; i++) go(i % 2 ? "a" : "b");
        let steps = 0;
        while (trail.travel(-1, all)) steps++;
        expect(steps).toBe(99);
    });
    it("changes no draft and no route", () => {
        const before = { drafts: { a: "words" }, routes: { a: "x" }, held: { b: "y" } };
        useUi.setState(before);
        go("a");
        go("b");
        trail.travel(-1, all);
        expect(useUi.getState()).toMatchObject(before);
    });
});

describe("where the person was reading", () => {
    it("comes back with the chat", () => {
        go("a");
        const spot = { chatId: "a", id: "$5", top: -12, end: false };
        trail.noteSpot(spot);
        go("b");
        trail.travel(-1, all);
        expect(useUi.getState().target).toEqual(spot);
    });
    it("is the end of the chat for someone who was there, whatever arrived since", () => {
        go("a");
        trail.noteSpot({ chatId: "a", id: "$5", top: 0, end: true });
        go("b");
        trail.travel(-1, all);
        expect(useUi.getState().target).toBeUndefined();
    });
    it("counts a jump inside a chat as a step", () => {
        go("a");
        trail.noteSpot({ chatId: "a", id: "$9", top: 40, end: false });
        openAt("a", "$1");
        trail.travel(-1, all);
        expect([here(), useUi.getState().target?.id]).toEqual(["a", "$9"]);
        trail.travel(1, all);
        expect(useUi.getState().target?.id).toBe("$1");
    });
});

describe("results of a search", () => {
    it("stay with the place that they led to", () => {
        go("a");
        const first = { query: "one", here: false, convo: "b" };
        openAt("b", "$1");
        useUi.setState({ results: first });
        openAt("c", "$2");
        useUi.setState({ results: { query: "two", here: false, convo: "c" } });
        trail.travel(-1, all);
        expect([here(), useUi.getState().results]).toEqual(["b", first]);
        trail.travel(1, all);
        expect(useUi.getState().results?.query).toBe("two");
    });
    it("don't come back once they are forgotten", () => {
        openAt("b", "$1");
        useUi.setState({ results: { query: "one", here: false, convo: "b" } });
        useUi.setState({ results: undefined });
        go("a");
        trail.travel(-1, all);
        expect(useUi.getState().results).toBeUndefined();
    });
});

it("only goes back by the phone's button to a place that led here without the list", () => {
    go("a");
    go("b");
    expect([trail.backWithin(all), here()]).toEqual([true, "a"]);
    expect(trail.backWithin(all)).toBe(false);
    go(undefined);
    go("c");
    expect(trail.backWithin(all)).toBe(false);
});
