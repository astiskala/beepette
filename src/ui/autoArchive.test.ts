// @vitest-environment happy-dom
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Chat, Message } from "../domain/types.ts";
import type { Organise, Session, Snapshot, Source } from "../source/source.ts";
import { useAutoArchive } from "./autoArchive.ts";
import { SourceContext, useBuildInbox } from "./data.ts";
import { SessionContext } from "./session.ts";
import { useUi } from "./state.ts";

const MINUTE = 60_000;
const START = 1_700_000_000_000;
const old = { at: START - 60 * MINUTE, mine: true };
const chat = (id: string, o: Partial<Chat> = {}): Chat => ({
    ...{ id, name: id, group: false, route: { state: "clear", accountId: "w" }, participants: [] },
    ...{ capabilities: {}, archived: false, lowPriority: false, muted: false },
    ...{ unread: 0, markedUnread: false, mentions: 0, preview: "", lastActivity: old.at, lastMessage: old },
    ...o,
});

let snapshot: Snapshot;
let messages: Partial<Message>[];
let asked: [string, Organise][];
/** What becomes of each change. */
let save: (id: string) => Promise<void>;
const listeners = new Set<() => void>();
const show = (next: Partial<Snapshot>) => {
    snapshot = { ...snapshot, ...next };
    listeners.forEach((l) => l());
};
const update = (id: string, o: Partial<Chat>) =>
    show({ chats: snapshot.chats.map((c) => (c.id === id ? { ...c, ...o } : c)) });
/** Shows a change at once, and takes it back if it can't be saved, as the real one does. */
const source = {
    subscribe: (l: () => void) => {
        listeners.add(l);
        return () => listeners.delete(l);
    },
    snapshot: () => snapshot,
    page: () => ({ messages, hasOlder: false, loading: false }),
    organise: async (id: string, change: Organise) => {
        asked.push([id, change]);
        update(id, change);
        await save(id).catch((e: unknown) => {
            update(id, { archived: false });
            throw e;
        });
    },
} as unknown as Source;

const Probe = () => {
    useAutoArchive(useBuildInbox());
    return null;
};
let root: Root;
const render = (session?: Session): void => {
    const page: ReactElement = createElement(SourceContext, { value: source }, createElement(Probe));
    act(() => root.render(createElement(SessionContext, { value: session }, page)));
};
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const archived = () => asked.map(([id]) => id);
const blank = useUi.getState();

beforeEach(() => {
    vi.useFakeTimers({ now: START });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    useUi.setState({ ...blank, archiveAnswered: 10 * MINUTE }, true);
    asked = [];
    messages = [];
    save = () => Promise.resolve();
    snapshot = {
        ...{ networks: [], accounts: [], merged: [], chats: [chat("a"), chat("b")] },
        ...{ changes: "on", status: { kind: "live", text: "" } },
    };
    root = createRoot(document.createElement("div"));
});
afterEach(() => {
    act(() => root.unmount());
    document.body.replaceChildren();
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

it("is off until the person sets a rule", async () => {
    expect([blank.archiveAnswered, blank.archiveQuiet]).toEqual([0, 0]);
    useUi.setState(blank, true);
    render();
    await pass(60 * MINUTE);
    expect(asked).toEqual([]);
});
it("archives what is due, once, and only that", async () => {
    show({ chats: [chat("a"), chat("b", { unread: 1 }), chat("c", { pinOrder: 1 })] });
    render();
    await pass(5 * MINUTE);
    expect(asked).toEqual([["a", { archived: true }]]);
    expect(useUi.getState().toast).toBeUndefined();
});
it("archives a chat when its time comes while the page is open", async () => {
    show({ chats: [chat("a", { lastActivity: START, lastMessage: { at: START, mine: true } })] });
    render();
    await pass(9 * MINUTE);
    expect(asked).toEqual([]);
    await pass(2 * MINUTE);
    expect(archived()).toEqual(["a"]);
});
it("archives every member of a merged chat", async () => {
    show({ merged: [{ id: "m", name: "M", chatIds: ["a", "b"] }] });
    render();
    await pass(MINUTE);
    expect(archived().sort()).toEqual(["a", "b"]);
});
it.each<[string, Partial<Snapshot>]>([
    ["there is no connection", { status: { kind: "offline", text: "" } }],
    ["it is still catching up", { status: { kind: "connecting", text: "" } }],
    ["this browser isn't verified", { changes: "unverified" }],
    ["the account signed out", { changes: "ended" }],
])("does nothing while %s", async (_, state) => {
    show(state);
    render();
    await pass(10 * MINUTE);
    expect(asked).toEqual([]);
});
it("waits until the drafts from last time are back", async () => {
    render({} as Session);
    await pass(5 * MINUTE);
    expect(asked).toEqual([]);
    act(() => useUi.setState({ remembered: true, drafts: { a: "Almost" } }));
    await pass(MINUTE);
    expect(archived()).toEqual(["b"]);
});
it.each<[string, () => void]>([
    ["is open", () => useUi.setState({ selected: "a" })],
    ["has a draft", () => useUi.setState({ drafts: { a: "Almost" } })],
    ["has a reply started", () => useUi.setState({ replies: { a: {} as Message } })],
    ["has an edit started", () => useUi.setState({ edits: { a: { message: {} as Message, text: "", people: [] } } })],
    ["has a file attached", () => useUi.setState({ attached: { a: [{}] as never } })],
    ["is reading a file", () => useUi.setState({ reading: { a: 1 } })],
    ["is preparing a recording", () => useUi.setState({ preparingVoice: { a: true } })],
    [
        "has the focus",
        () => {
            const row = document.createElement("button");
            row.dataset.chat = "a";
            document.body.append(row);
            row.focus();
        },
    ],
])("leaves a chat alone that %s", async (_, begin) => {
    begin();
    render();
    await pass(5 * MINUTE);
    expect(archived()).toEqual(["b"]);
});
it.each<[string, Partial<Message>, string[]]>([
    ["waits", { mine: true, queuedId: "q", delivery: "waiting" }, []],
    ["is on its way", { mine: true, delivery: "sending" }, []],
    ["failed", { mine: true, delivery: "failed" }, []],
    ["may not have left", { mine: true, delivery: "unknown" }, []],
    ["arrived", { mine: true, delivery: "delivered" }, ["a"]],
])("keeps a chat in sight while the person's message isn't sent: it %s", async (_, message, gone) => {
    show({ chats: [chat("a")] });
    messages = [message];
    render();
    await pass(MINUTE);
    expect(archived()).toEqual(gone);
});
it("looks again right before each chat, because a message can arrive meanwhile", async () => {
    save = () => {
        update("b", { unread: 1, lastActivity: Date.now() });
        return Promise.resolve();
    };
    render();
    await pass(5 * MINUTE);
    expect(archived()).toEqual(["a"]);
});
it("stops as soon as the rule is turned off", async () => {
    save = () => {
        useUi.setState({ archiveAnswered: 0 });
        return Promise.resolve();
    };
    render();
    await pass(5 * MINUTE);
    expect(archived()).toEqual(["a"]);
});
it("stops at a failure, and tries again a minute later", async () => {
    save = () => Promise.reject(new Error("Try later."));
    render();
    await pass(6_000);
    expect(archived()).toEqual(["a"]);
    // The failure put it back in the inbox. That wasn't the person.
    expect(useUi.getState().returned).toEqual({});
    save = () => Promise.resolve();
    await pass(MINUTE);
    expect(archived()).toEqual(["a", "a", "b"]);
});
it("doesn't start a second round while one is still going", async () => {
    save = () => new Promise(() => undefined);
    render();
    await pass(10 * MINUTE);
    expect(archived()).toEqual(["a"]);
});
it("leaves a chat in the inbox that the person moved back, until they answer it again", async () => {
    show({ chats: [chat("a")] });
    render();
    await pass(MINUTE);
    act(() => update("a", { archived: false }));
    await pass(60 * MINUTE);
    expect(archived()).toEqual(["a"]);
    expect(Object.keys(useUi.getState().returned)).toEqual(["a"]);
    act(() => update("a", { lastActivity: Date.now(), lastMessage: { at: Date.now(), mine: true } }));
    expect(useUi.getState().returned).toEqual({});
    await pass(12 * MINUTE);
    expect(archived()).toEqual(["a", "a"]);
});
it("remembers nothing about chats that come back while no rule is on", () => {
    useUi.setState(blank, true);
    show({ chats: [chat("a", { archived: true })] });
    render();
    act(() => update("a", { archived: false }));
    expect(useUi.getState().returned).toEqual({});
});
