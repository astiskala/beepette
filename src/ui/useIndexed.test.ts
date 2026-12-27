// @vitest-environment happy-dom
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Entry } from "../domain/findable.ts";
import { SearchIndex } from "../domain/search.ts";
import type { Source } from "../source/source.ts";
import { SourceContext } from "./data.ts";
import { useChoice } from "./useChoice.ts";
import { useIndexed } from "./useIndexed.ts";

let index: SearchIndex;
/** What the page shows, and every state it was in. */
let shown: string[] | string | undefined;
const history: string[] = [];
let asked: number;
/** Holds back the answers, to let them go one by one. */
let held: (() => void)[] | undefined;
let root: Root;
let listeners: Set<() => void>;

const entriesIn = (hits: Entry[]) => hits;
/** One question for each query, the same each time. */
const asks = new Map<string, () => Promise<Entry[]>>();
const askFor = (query: string) => {
    const ask = () => {
        asked++;
        const { hits } = index.find(query);
        return new Promise<Entry[]>((resolve) => (held ? held.push(() => resolve(hits)) : resolve(hits)));
    };
    return asks.get(query) ?? asks.set(query, ask).get(query) ?? ask;
};
const Probe = ({ query }: { query: string }) => {
    const { answer, error, lasts } = useIndexed({ ask: askFor(query), about: query, entriesIn, failed: "Failed." });
    const now = error ?? answer?.filter(lasts).map((e) => e.text);
    useLayoutEffect(() => {
        shown = now;
        history.push(String(now));
    });
    return null;
};
const render = (query: string) => {
    act(() => {
        root.render(createElement(SourceContext, { value: source }, createElement(Probe, { query })));
    });
};
/** Closes whatever is open. */
const close = () => {
    act(() => {
        root.unmount();
    });
};
const searchCare = {
    watch: (l: () => void) => {
        listeners.add(l);
        return () => void listeners.delete(l);
    },
};
const source = { searchCare } as unknown as Source;
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const answerFirst = () => act(async () => Promise.resolve(held?.shift()?.()));
/** Changes the index, and tells the page as the app does. */
const change = (what: () => void) => {
    what();
    listeners.forEach((l) => l());
};
const put = (id: string, text: string, o: Partial<Entry> = {}) =>
    index.put({ chatId: "c", id, at: Number(id), sender: "Ana", by: "ana", text, ...o });
const edit = (id: string, text: string, at: number) =>
    index.edit({ chatId: "c", id, by: "ana", text, at, edit: `e${at}` });

beforeEach(() => {
    vi.useFakeTimers({ now: 1000 });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    index = new SearchIndex();
    listeners = new Set();
    held = undefined;
    asked = 0;
    history.length = 0;
    asks.clear();
    root = createRoot(document.createElement("div"));
});
afterEach(() => {
    close();
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

it("drops each disappearing message at its time, though nothing else happens", async () => {
    put("1", "van stays");
    put("2", "van until 5", { until: 5000 });
    put("3", "van until 8", { until: 8000 });
    render("van");
    await pass(0);
    expect(shown).toEqual(["van until 8", "van until 5", "van stays"]);
    await pass(3999);
    expect(shown).toHaveLength(3);
    await pass(1);
    expect(shown).toEqual(["van until 8", "van stays"]);
    await pass(3000);
    expect(shown).toEqual(["van stays"]);
});

it("doesn't wait for the index to drop one, nor shows one that ended while the answer was on its way", async () => {
    put("1", "van stays");
    put("2", "van secret", { until: 2000 });
    put("3", "van late", { until: 9000 });
    held = [];
    render("van");
    await pass(0);
    await answerFirst();
    expect(shown).toHaveLength(3);
    await pass(1100);
    // The next answer is still being held back.
    expect(shown).toEqual(["van late", "van stays"]);

    await pass(8000);
    await answerFirst();
    expect(shown).toEqual(["van stays"]);

    put("4", "boat secret", { until: 12_000 });
    held = [];
    render("boat");
    await pass(0);
    vi.setSystemTime(13_000);
    await answerFirst();
    expect(shown).toEqual([]);
});

it("looks at the time again when the page wakes up", async () => {
    put("1", "van secret", { until: 60_000 });
    render("van");
    await pass(0);
    // The clock went on while the timers stood still.
    vi.setSystemTime(70_000);
    expect(shown).toHaveLength(1);
    act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(shown).toEqual([]);
});

it("follows edits, deletions and an emptied index", async () => {
    put("1", "a van");
    put("2", "a boat");
    render("van");
    await pass(0);
    expect(shown).toEqual(["a van"]);
    change(() => edit("2", "a van after all", 10));
    await pass(400);
    expect(shown).toEqual(["a van after all", "a van"]);
    change(() => edit("1", "a bike", 11));
    await pass(400);
    expect(shown).toEqual(["a van after all"]);
    change(() => index.remove("c", "2"));
    await pass(400);
    expect(shown).toEqual([]);
    change(() => put("3", "one more van"));
    await pass(400);
    expect(shown).toHaveLength(1);
    change(() => (index = new SearchIndex()));
    await pass(400);
    expect(shown).toEqual([]);
    // What was there stayed until the next answer.
    expect(history.filter((h) => h === "undefined")).toHaveLength(1);
});

it("never shows the answer to an earlier question", async () => {
    put("1", "a van");
    put("2", "a boat");
    held = [];
    render("van");
    await pass(0);
    render("boat");
    await pass(0);
    const [van, boat] = held;
    await act(async () => Promise.resolve(boat?.()));
    expect(shown).toEqual(["a boat"]);
    await act(async () => Promise.resolve(van?.()));
    expect(shown).toEqual(["a boat"]);
    render("bike");
    expect(shown).toBeUndefined();
});

it("asks one question at a time, however fast the index changes", async () => {
    render("van");
    await pass(0);
    expect(asked).toBe(1);
    held = [];
    for (let i = 0; i < 100; i++) {
        change(() => put(String(i), "van"));
        await pass(20);
    }
    // The first one hasn't been answered, so there is no second.
    expect(asked).toBe(2);
    await answerFirst();
    await pass(400);
    expect(asked).toBe(3);
    await answerFirst();
    expect(shown).toHaveLength(100);
    await pass(10_000);
    expect(asked).toBe(3);
});

it("stops asking and listening once it is closed", async () => {
    put("1", "van", { until: 5000 });
    render("van");
    await pass(0);
    change(() => put("2", "van"));
    close();
    expect([listeners.size, vi.getTimerCount()]).toEqual([0, 0]);
    await pass(10_000);
    expect(asked).toBe(1);
    root = createRoot(document.createElement("div"));
});

it("says when it can't look, and tries again after a change", async () => {
    const find = vi.spyOn(index, "find").mockImplementationOnce(() => {
        throw new Error("Not now.");
    });
    asks.set("van", async () => Promise.resolve(index.find("van").hits));
    render("van");
    await pass(0);
    expect(shown).toBe("Not now.");
    find.mockRestore();
    change(() => put("1", "van"));
    await pass(400);
    expect(shown).toEqual(["van"]);
});

it("keeps the chosen result when others come and go, and takes a neighbour when it goes itself", () => {
    let choice: ReturnType<typeof useChoice> | undefined;
    const List = ({ hits }: { hits: string[] }) => {
        const now = useChoice(0, hits, 0, undefined);
        useLayoutEffect(() => {
            choice = now;
        });
        return null;
    };
    const list = (...hits: string[]) => {
        act(() => {
            root.render(createElement(List, { hits }));
        });
    };
    const down = () => {
        act(() => {
            choice?.step(1);
        });
    };
    list("a", "b", "c");
    down();
    expect(choice?.active).toBe(1);
    list("new", "a", "b", "c");
    expect(choice?.active).toBe(2);
    list("b", "c");
    expect(choice?.active).toBe(0);
    down();
    list("b");
    expect(choice?.active).toBe(0);
    list();
    expect(choice?.active).toBeUndefined();
});
