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
const silent: (boolean | null | undefined)[] = [];
const close = vi.fn();
let permission: string;
let inFront: boolean;
let snapshot: Snapshot;
let root: Root;
const chat = (extra: Partial<Conversation> = {}) => {
    const c = { id: "a", name: "Dana", preview: "hi", unread: 0, mentions: 0, lastActivity: 1, ...extra };
    const route = { state: "clear", accountId: "signal-1" };
    return { ...c, networkIds: [], labels: [], chats: [{ ...c, route }] } as unknown as Conversation;
};
const dir = { networks: new Map(), accounts: new Map([["signal-1", { id: "signal-1", networkId: "signal" }]]) };
const Probe = ({ c }: { c: Conversation }) => {
    useAlerts({ all: [c], byId: new Map([[c.id, c]]), dir } as unknown as Inbox);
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
        vi.fn(function (this: Notification, title: string, options: NotificationOptions) {
            notify(title, options);
            silent.push(options.silent);
            this.close = close;
        }),
    );
    Object.defineProperty(Notification, "permission", { get: () => permission });
    inFront = false;
    vi.spyOn(document, "hasFocus").mockImplementation(() => inFront);
    silent.length = 0;
    close.mockClear();
    useUi.setState({
        alerts: "text",
        requestAlerts: false,
        alertsFor: "all",
        silentNetworks: [],
        alertSound: "device",
    });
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
    ["its network is turned off", () => useUi.setState({ silentNetworks: ["signal"] })],
    ["only mentions are wanted", () => useUi.setState({ alertsFor: "mentions" })],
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
it.each<[string, () => void]>([
    ["the inbox closes", () => act(() => root.unmount())],
    ["the page is left, as when Beepette is locked", () => window.dispatchEvent(new Event("pagehide"))],
])("closes what it shows when %s", (_what, happens) => {
    arrives();
    vi.advanceTimersByTime(5000);
    expect(close).not.toHaveBeenCalled();
    happens();
    expect(close).toHaveBeenCalledOnce();
});
it("leaves the sound to the device, or asks for none", () => {
    arrives();
    vi.advanceTimersByTime(5000);
    useUi.setState({ alertSound: "none" });
    render(chat({ unread: 2, lastActivity: Date.now() + 5 }));
    vi.advanceTimersByTime(5000);
    expect(silent).toEqual([undefined, true]);
});
it("plays its own chime in place of the device's sound, unless the browser allows none", async () => {
    let state = "running";
    const started = vi.fn();
    const part = () => ({ connect: (to: unknown) => to, start: started, stop: vi.fn() });
    const ramp = { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() };
    vi.stubGlobal(
        "AudioContext",
        vi.fn(function () {
            return {
                resume: () => Promise.resolve(),
                currentTime: 0,
                destination: {},
                get state() {
                    return state;
                },
            };
        }),
    );
    vi.stubGlobal(
        "OscillatorNode",
        vi.fn(function () {
            return part();
        }),
    );
    vi.stubGlobal(
        "GainNode",
        vi.fn(function () {
            return { ...part(), gain: ramp };
        }),
    );
    useUi.setState({ alertSound: "chime" });
    arrives();
    await vi.advanceTimersByTimeAsync(5000);
    state = "suspended";
    render(chat({ unread: 2, lastActivity: Date.now() + 5 }));
    await vi.advanceTimersByTimeAsync(5000);
    expect(silent).toEqual([true, undefined]);
    expect(started).toHaveBeenCalledTimes(2);
});
