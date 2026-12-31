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
    id,
    name: id,
    group: false,
    participants: [],
    capabilities: {},
    preview: "",
    lastActivity: 1,
    archived: false,
    lowPriority: false,
    muted: false,
    unread: 3,
    markedUnread: false,
    mentions: 0,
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
    vi.restoreAllMocks();
    vi.resetModules();
    history.replaceState(null, "");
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
/** Tells the page that the browser went to an entry. The first chat that was opened is number 1. */
const visit = (place: number, now = all) => trail.follow({ place }, now);

describe("going back by touch", () => {
    it("follows the order of the visits", () => {
        for (const id of ["a", "b", "c"]) go(id);
        expect([trail.goBack(all), here()]).toEqual([true, "b"]);
        expect([trail.goBack(all), here()]).toEqual([true, "a"]);
        expect([trail.goBack(all), here()]).toEqual([false, "a"]);
        go("d");
        trail.goBack(all);
        expect(here()).toBe("a");
    });
    it("passes over chats that are gone, and finds those that were merged since", () => {
        for (const id of ["a", "b", "c", "d"]) go(id);
        trail.goBack(inbox("a b d"));
        expect(here()).toBe("b");
        go("d");
        trail.goBack(inbox("a b d", [{ id: "m", name: "M", chatIds: ["a", "b"] }]));
        expect(here()).toBe("m");
    });
    it("doesn't stop at a chat that became part of the open one", () => {
        for (const id of ["c", "a", "b", "m"]) go(id);
        trail.goBack(inbox("a b c", [{ id: "m", name: "M", chatIds: ["a", "b"] }]));
        expect(here()).toBe("c");
    });
    it("keeps a limited number of places", () => {
        for (let i = 0; i < 300; i++) go(i % 2 ? "a" : "b");
        let steps = 0;
        while (trail.goBack(all)) steps++;
        expect(steps).toBe(99);
    });
    it("changes no draft and no route", () => {
        const before = { drafts: { a: "words" }, routes: { a: "x" }, held: { b: "y" } };
        useUi.setState(before);
        go("a");
        go("b");
        trail.goBack(all);
        expect(useUi.getState()).toMatchObject(before);
    });
    it("only goes to a place that led here without the list, on a phone", () => {
        go("a");
        go("b");
        expect([trail.backWithin(all), here()]).toEqual([true, "a"]);
        expect(trail.backWithin(all)).toBe(false);
        go(undefined);
        go("c");
        expect(trail.backWithin(all)).toBe(false);
    });
});

describe("following the browser", () => {
    const stay = () => vi.spyOn(history, "go").mockImplementation(() => undefined);
    it("shows the place that a number stands for, and nothing at the first one", () => {
        for (const id of ["a", "b"]) go(id);
        visit(1);
        expect(here()).toBe("a");
        visit(2);
        expect(here()).toBe("b");
        trail.follow(null, all);
        expect(here()).toBeUndefined();
    });
    it("goes on in the same direction past a chat that is gone", () => {
        const step = stay();
        for (const id of ["a", "b", "c"]) go(id);
        const left = inbox("a c");
        visit(2, left);
        expect([here(), step.mock.calls]).toEqual(["c", [[-1]]]);
        visit(1, left);
        visit(2, left);
        expect(step).toHaveBeenLastCalledWith(1);
        visit(3, left);
        expect(here()).toBe("c");
    });
    it("closes what lies on top", () => {
        for (const id of ["a", "b"]) go(id);
        useUi.setState({ dialog: "settings" });
        visit(1);
        expect(useUi.getState().dialog).toBeUndefined();
    });
    it("passes entries from before a reload in one step, both ways", async () => {
        history.replaceState({ place: 7 }, "");
        vi.resetModules();
        trail = await import("./trail.ts");
        const step = stay();
        visit(6);
        expect(step).toHaveBeenLastCalledWith(-6);
        visit(0);
        visit(1);
        expect(step).toHaveBeenLastCalledWith(6);
        visit(7);
        expect(step).toHaveBeenCalledTimes(2);
        visit(9);
        expect(step).toHaveBeenLastCalledWith(-2);
    });
});

describe("where the person was reading", () => {
    it("comes back with the chat", () => {
        go("a");
        const spot = { chatId: "a", id: "$5", top: -12, end: false };
        trail.noteSpot(spot);
        go("b");
        trail.goBack(all);
        expect(useUi.getState().target).toEqual(spot);
    });
    it("is the end of the chat for someone who was there, whatever arrived since", () => {
        go("a");
        trail.noteSpot({ chatId: "a", id: "$5", top: 0, end: true });
        go("b");
        trail.goBack(all);
        expect(useUi.getState().target).toBeUndefined();
    });
    it("counts a jump inside a chat as a step", () => {
        go("a");
        trail.noteSpot({ chatId: "a", id: "$9", top: 40, end: false });
        openAt("a", "$1");
        trail.goBack(all);
        expect([here(), useUi.getState().target?.id]).toEqual(["a", "$9"]);
        visit(2);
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
        trail.goBack(all);
        expect([here(), useUi.getState().results]).toEqual(["b", first]);
        visit(3);
        expect(useUi.getState().results?.query).toBe("two");
    });
    it("don't come back once they are forgotten", () => {
        openAt("b", "$1");
        useUi.setState({ results: { query: "one", here: false, convo: "b" } });
        useUi.setState({ results: undefined });
        go("a");
        trail.goBack(all);
        expect(useUi.getState().results).toBeUndefined();
    });
});
