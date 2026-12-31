// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Chat, Delivery, Message } from "../domain/types.ts";
import type { Organise, Snapshot, Source } from "../source/source.ts";
import { keepOpen, sendIn, useArchiveOnReply } from "./archiveOnReply.ts";
import { SourceContext, useBuildInbox, type Inbox } from "./data.ts";
import { useUi } from "./state.ts";

const chat = (id: string, o: Partial<Chat> = {}): Chat => ({
    id,
    name: id,
    group: false,
    route: { state: "clear", accountId: "w" },
    participants: [],
    capabilities: {},
    archived: false,
    lowPriority: false,
    muted: false,
    unread: 0,
    markedUnread: false,
    mentions: 0,
    preview: "",
    lastActivity: 1,
    ...o,
});
const message = (id: string, o: Partial<Message> = {}): Message => ({
    id,
    chatId: "a",
    senderId: "me",
    senderName: "You",
    mine: true,
    at: 1,
    body: { kind: "text", text: id },
    delivery: "delivered",
    ...o,
});

let snapshot: Snapshot;
let messages: Message[];
let asked: [string, Organise][];
let inbox: Inbox;
let root: Root;
const listeners = new Set<() => void>();
const changed = () => act(() => listeners.forEach((l) => l()));
const show = (chats: Chat[], merged: Snapshot["merged"] = []) => {
    snapshot = { ...snapshot, chats, merged };
    changed();
};
/** Puts every message sent since into this state. */
const sent = (o: Partial<Message>) => {
    messages = messages.map((m) => (m.id.startsWith("new") ? { ...m, ...o } : m));
    changed();
};
const source = {
    subscribe: (l: () => void) => {
        listeners.add(l);
        return () => listeners.delete(l);
    },
    snapshot: () => snapshot,
    page: () => ({ messages, hasOlder: false, loading: false }),
    send: (_: string, { text }: { text: string }) => {
        messages = [...messages, message(text, { queuedId: text, delivery: "waiting" })];
    },
    organise: (id: string, change: Organise) => {
        asked.push([id, change]);
        return Promise.resolve();
    },
} as unknown as Source;
const Probe = () => {
    const now = useBuildInbox();
    useArchiveOnReply(now, now.all);
    useProbe(now);
    return null;
};
const useProbe = (now: Inbox) => void (inbox = now);
const ARRIVED: Partial<Message> = { queuedId: undefined as never, delivery: "sent" };
const blank = useUi.getState();

beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    useUi.setState({ ...blank, archiveOnReply: true, selected: "a" }, true);
    asked = [];
    messages = [message("old")];
    snapshot = {
        networks: [],
        accounts: [],
        merged: [],
        chats: [chat("a"), chat("b")],
        changes: "on",
        status: { kind: "live", text: "" },
    };
    root = createRoot(document.createElement("div"));
    act(() => root.render(createElement(SourceContext, { value: source }, createElement(Probe))));
});
afterEach(() => {
    act(() => root.unmount());
    vi.unstubAllGlobals();
});

it("is off until the person turns it on", () => {
    expect(blank.archiveOnReply).toBe(false);
    useUi.setState({ archiveOnReply: false });
    sendIn(source, "a", [{ text: "new" }]);
    sent(ARRIVED);
    expect(asked).toEqual([]);
});
it("archives the chat once the reply has arrived, closes it and offers to undo", () => {
    sendIn(source, "a", [{ text: "new" }]);
    changed();
    expect(asked).toEqual([]);
    sent(ARRIVED);
    changed();
    expect(asked).toEqual([["a", { archived: true }]]);
    expect(useUi.getState()).toMatchObject({ selected: undefined, landing: { id: "b" }, replied: {} });
    expect(useUi.getState().toast?.undo).toBeDefined();
});
it.each<Delivery>(["waiting", "sending", "accepted", "failed", "unknown"])(
    "keeps the chat while its message is %s, and archives it if that works out",
    (delivery) => {
        sendIn(source, "a", [{ text: "new" }]);
        sent({ queuedId: undefined as never, delivery });
        expect(asked).toEqual([]);
        sent(ARRIVED);
        expect(asked).toHaveLength(1);
    },
);
it("waits for all of several messages", () => {
    sendIn(source, "a", [{ text: "new 1" }, { text: "new 2" }]);
    messages = messages.map((m) => (m.id === "new 1" ? { ...m, ...ARRIVED } : m));
    changed();
    expect(asked).toEqual([]);
    sent(ARRIVED);
    expect(asked).toHaveLength(1);
});
it.each<Delivery>(["failed", "accepted"])("isn't held up by an older message, now loaded, that is %s", (delivery) => {
    sendIn(source, "a", [{ text: "new" }]);
    messages = [message("older", { delivery }), ...messages];
    sent(ARRIVED);
    expect(asked).toHaveLength(1);
});
it("doesn't take an older message that is loaded meanwhile for the reply", () => {
    sendIn(source, "a", [{ text: "new" }]);
    messages = [message("older"), message("old")];
    changed();
    expect(asked).toEqual([]);
});
it("goes by what is unread now, not by what the page last showed", () => {
    sendIn(source, "a", [{ text: "new" }]);
    // The network's report counts as a message until it can be read.
    show([chat("a", { unread: 2 }), chat("b")]);
    snapshot = { ...snapshot, chats: [chat("a"), chat("b")] };
    sent(ARRIVED);
    expect(asked).toHaveLength(1);
});
it("doesn't archive for a message that was dropped", () => {
    sendIn(source, "a", [{ text: "new" }]);
    messages = [message("old")];
    changed();
    expect(asked).toEqual([]);
});
it("doesn't take an edit for a reply", () => {
    sendIn(source, "a", [{ text: "new", edits: message("old") }]);
    sent(ARRIVED);
    expect(asked).toEqual([]);
});
it("doesn't archive for a reply in a thread, which is open beside the chat", () => {
    sendIn(source, "a", [{ text: "new", thread: { first: message("old"), last: "old" } }]);
    sent(ARRIVED);
    expect(asked).toEqual([]);
});
it("archives every member of a merged chat", () => {
    show([chat("a"), chat("b")], [{ id: "m", name: "M", chatIds: ["a", "b"] }]);
    sendIn(source, "a", [{ text: "new" }]);
    sent(ARRIVED);
    expect(asked.map(([id]) => id).sort()).toEqual(["a", "b"]);
});
it.each<[string, () => void]>([
    ["is pinned", () => show([chat("a", { pinOrder: 1 })])],
    ["is archived already", () => show([chat("a", { archived: true })])],
    ["has something unread", () => show([chat("a", { unread: 1 })])],
    ["was answered meanwhile", () => (messages = [...messages, message("theirs", { mine: false })])],
    ["has more being written", () => useUi.setState({ drafts: { a: "And" } })],
    ["has a draft in a thread", () => useUi.setState({ drafts: { "a/root": "And" } })],
    ["is reading a file for a thread", () => useUi.setState({ reading: { "a/root": 1 } })],
    ["has a reply started", () => useUi.setState({ replies: { a: message("old") } })],
    ["has an edit started", () => useUi.setState({ edits: { a: { message: message("old"), text: "", people: [] } } })],
    ["has a file attached", () => useUi.setState({ attached: { a: [{}] as never } })],
    ["is reading a file", () => useUi.setState({ reading: { a: 1 } })],
    ["is preparing a recording", () => useUi.setState({ preparingVoice: { a: true } })],
    ["is being recorded in", () => keepOpen(inbox.byId.get("a")!)],
    ["is no longer meant to go", () => useUi.setState({ archiveOnReply: false })],
])("leaves a chat alone that %s", (_, begin) => {
    sendIn(source, "a", [{ text: "new" }]);
    begin();
    sent(ARRIVED);
    expect(asked).toEqual([]);
});
