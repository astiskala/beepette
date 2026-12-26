// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Conversation } from "../domain/inbox.ts";
import type { Snapshot, Source } from "../source/source.ts";
import { SourceContext, type Inbox } from "./data.ts";
import { useUi } from "./state.ts";
import { useAlerts } from "./useAlerts.ts";

const shown: [string, string | undefined][] = [];
let permission: string;
let inFront: boolean;
let snapshot: Snapshot;
let root: Root;
const chat = (extra: Partial<Conversation> = {}) =>
    ({
        id: "a",
        name: "Dana",
        preview: "hi",
        unread: 0,
        mentions: 0,
        lastActivity: 1,
        chats: [],
        networkIds: [],
        labels: [],
        ...extra,
    }) as unknown as Conversation;
const Probe = ({ c }: { c: Conversation }) => {
    useAlerts({ all: [c], byId: new Map([[c.id, c]]) } as unknown as Inbox);
    return null;
};
const source = { subscribe: () => () => undefined, snapshot: () => snapshot } as unknown as Source;
const render = (c: Conversation) =>
    act(() => root.render(createElement(SourceContext, { value: source }, createElement(Probe, { c }))));

beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    shown.length = 0;
    permission = "granted";
    snapshot = { status: { kind: "live", text: "" }, changes: "on" } as Snapshot;
    const notify = (title: string, { body }: { body?: string }) => void shown.push([title, body]);
    vi.stubGlobal(
        "Notification",
        vi.fn(function (title: string, options: { body?: string }) {
            notify(title, options);
        }),
    );
    Object.defineProperty(Notification, "permission", { get: () => permission });
    inFront = false;
    vi.spyOn(document, "hasFocus").mockImplementation(() => inFront);
    useUi.setState({ alerts: "text", requestAlerts: false });
    root = createRoot(document.createElement("div"));
    render(chat());
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});
const arrives = (extra: Partial<Conversation> = {}) =>
    render(chat({ unread: 1, lastActivity: Date.now() + 5, ...extra }));

it("shows a message request only if the person wants that", () => {
    arrives({ aside: "request" });
    vi.advanceTimersByTime(5000);
    expect(shown).toEqual([]);
    useUi.setState({ requestAlerts: true });
    render(chat({ aside: "request", unread: 2, lastActivity: Date.now() + 5 }));
    vi.advanceTimersByTime(5000);
    expect(shown).toEqual([["Dana", "hi"]]);
});
it("shows a new message once", () => {
    arrives();
    vi.advanceTimersByTime(5000);
    expect(shown).toEqual([["Dana", "hi"]]);
});
it.each<[string, () => void]>([
    ["the chat is snoozed", () => arrives({ snoozedUntil: Date.now() + 1e6 })],
    ["the chat is muted", () => arrives({ muted: true })],
    ["the chat is archived", () => arrives({ archived: true })],
    ["it is read elsewhere", () => arrives({ unread: 0 })],
    ["alerts are turned off", () => useUi.setState({ alerts: "off" })],
    ["the browser no longer allows it", () => (permission = "denied")],
    ["the session ends", () => (snapshot = { ...snapshot, changes: "ended" })],
    ["the inbox closes", () => act(() => root.unmount())],
    ["the window comes to the front", () => (inFront = true)],
])("shows nothing if %s while it waits", (_what, happens) => {
    arrives();
    vi.advanceTimersByTime(500);
    happens();
    vi.advanceTimersByTime(5000);
    expect(shown).toEqual([]);
});
