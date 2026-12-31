// @vitest-environment happy-dom
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Reachable } from "../domain/newChats.ts";
import type { Source, Starter } from "../source/source.ts";
import { SourceContext } from "./data.ts";
import { useReach } from "./useReach.ts";

type Known = Awaited<ReturnType<Starter["people"]>>;

let root: Root;
let seen: ReturnType<typeof useReach>;
/** Lets an account say who it knows. */
let answer: Record<string, (known: Known) => void>;

const account = (accountId: string): Starter => ({
    accountId,
    people: () => new Promise((resolve) => (answer[accountId] = resolve)),
    find: () => Promise.resolve([]),
    start: () => Promise.reject(new Error("unused")),
    create: () => Promise.reject(new Error("unused")),
});
const Probe = () => {
    const now = useReach();
    useEffect(() => {
        seen = now;
    });
    return null;
};
const people: Reachable[] = [{ id: "a", name: "Dara" }];
const say = (id: string) => act(async () => Promise.resolve(answer[id]?.({ people, complete: true })));
const states = () => seen.reach?.map((r) => [r.starter.accountId, r.people.length, r.loading, r.late]);

beforeEach(async () => {
    vi.useFakeTimers();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    answer = {};
    const snapshot = { changes: "on" };
    const source = {
        snapshot: () => snapshot,
        subscribe: () => () => undefined,
        starters: () => Promise.resolve([account("quick"), account("slow")]),
    } as unknown as Source;
    root = createRoot(document.createElement("div"));
    await act(async () => {
        root.render(createElement(SourceContext, { value: source }, createElement(Probe)));
        await Promise.resolve();
    });
});
afterEach(() => {
    act(() => root.unmount());
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

it("shows everyone together when all accounts are quick", async () => {
    expect(seen.shown).toBe(false);
    await say("quick");
    expect(seen.shown).toBe(false);
    await say("slow");
    expect(seen.shown).toBe(true);
    expect(states()?.every(([, , , late]) => late === false)).toBe(true);
});

it("doesn't let a slow account hold up the others, and marks its people as late", async () => {
    await say("quick");
    act(() => void vi.advanceTimersByTime(2000));
    expect(seen.shown).toBe(true);
    expect(states()).toEqual([
        ["quick", 1, false, false],
        ["slow", 0, true, false],
    ]);
    await say("slow");
    expect(states()?.[1]).toEqual(["slow", 1, false, true]);
});
