// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MadeGroup, Source, Starter } from "../source/source.ts";
import { InboxContext, SourceContext, type Inbox } from "./data.ts";
import { NewGroup } from "./NewGroup.tsx";
import { useUi } from "./state.ts";

const PEOPLE = [
    { id: "a", name: "Dara" },
    { id: "b", name: "Lee" },
];
const network = { id: "network", name: "Network", short: "N", hue: 0 };
const inbox = {
    dir: {
        accounts: new Map([
            ["one", { id: "one", networkId: "network", label: "Work" }],
            ["two", { id: "two", networkId: "network", label: "Home" }],
        ]),
        networks: new Map([["network", network]]),
    },
    all: [],
    byId: new Map(),
    networks: [],
    labels: [],
    reminders: new Map(),
} as unknown as Inbox;

let el: HTMLElement;
let root: Root;
const onClose = vi.fn();
const create = vi.fn<Starter["create"]>();

beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    useUi.setState({ selected: undefined, toast: undefined });
    onClose.mockReset();
    create.mockReset();
    el = document.createElement("div");
    document.body.append(el);
    root = createRoot(el);
});
afterEach(() => {
    act(() => root.unmount());
    el.remove();
    vi.unstubAllGlobals();
});

/** An account that takes a group of two without a name. */
const account = (accountId: string): Starter => ({
    accountId,
    group: { least: 2, most: 2 },
    people: () => Promise.resolve({ people: PEOPLE, complete: true }),
    find: () => Promise.resolve([]),
    start: () => Promise.reject(new Error("unused")),
    create,
});
/** Shows the dialog for these accounts. */
const show = (...ids: string[]) => {
    const reach = ids.map((id) => ({
        starter: account(id),
        people: PEOPLE,
        partial: false,
        loading: false,
        late: false,
    }));
    const dialog = createElement(NewGroup, { reach, onClose });
    const inside = createElement(InboxContext, { value: inbox }, dialog);
    act(() => root.render(createElement(SourceContext, { value: {} as Source }, inside)));
};
const boxes = () => [...el.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
const button = () => [...el.querySelectorAll("button")].find((b) => b.textContent === "Create group");
const alert = () => el.querySelector('[role="alert"]')?.textContent;
/** Picks everyone, and asks for the group. */
const submit = async (answer: MadeGroup) => {
    create.mockResolvedValueOnce(answer);
    for (const box of boxes()) if (!box.checked) act(() => box.click());
    await act(async () => {
        button()?.click();
        await Promise.resolve();
    });
};

it("asks for what the network needs, and takes no name where there is none", () => {
    show("one");
    expect(el.querySelector('[aria-label="Group name"]')).toBeNull();
    expect(el.querySelector("select")).toBeNull();
    expect(el.textContent).toContain("Choose at least 2 people.");
    act(() => boxes()[0]?.click());
    expect(button()?.disabled).toBe(true);
    act(() => boxes()[1]?.click());
    expect(button()?.disabled).toBe(false);
});

it("forgets who was picked when the account changes", () => {
    show("one", "two");
    act(() => boxes()[0]?.click());
    expect(boxes()[0]?.checked).toBe(true);
    const select = el.querySelector("select");
    act(() => {
        if (select) select.value = "two";
        select?.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(boxes().map((b) => b.checked)).toEqual([false, false]);
    expect(el.textContent).toContain("Network, Home");
});

it("can be tried again after a refusal, but not when the group may exist", async () => {
    show("one");
    await submit({ kind: "refused", reason: "The network didn't allow it." });
    expect(alert()).toBe("The network didn't allow it.");
    expect(button()?.disabled).toBe(false);
    await submit({ kind: "unknown" });
    expect(alert()).toContain("may already exist");
    expect(button()?.disabled).toBe(true);
    expect(boxes().every((b) => b.disabled)).toBe(true);
    expect(create).toHaveBeenCalledTimes(2);
    expect(onClose).not.toHaveBeenCalled();
});

it("opens the new group, and says who isn't in it", async () => {
    show("one");
    await submit({ kind: "made", chatId: "new", shown: true, missing: ["Lee"] });
    expect(create).toHaveBeenCalledWith("", PEOPLE);
    expect(onClose).toHaveBeenCalledOnce();
    expect(useUi.getState().selected).toBe("new");
    expect(useUi.getState().toast?.text).toBe("The group is ready. Not added: Lee.");
});

it("says so when the group isn't here yet, instead of opening nothing", async () => {
    show("one");
    await submit({ kind: "made", chatId: "new", shown: false, missing: [] });
    expect(useUi.getState().selected).toBeUndefined();
    expect(useUi.getState().toast?.text).toContain("shows here soon");
});

it("tells the person what became of it after the dialog was closed", async () => {
    let settle: (made: MadeGroup) => void = () => undefined;
    create.mockReturnValueOnce(new Promise((resolve) => (settle = resolve)));
    show("one");
    for (const box of boxes()) act(() => box.click());
    act(() => button()?.click());
    act(() => root.render(null));
    await act(async () => {
        settle({ kind: "unknown" });
        await Promise.resolve();
    });
    expect(useUi.getState().toast?.text).toContain("may already exist");
});
