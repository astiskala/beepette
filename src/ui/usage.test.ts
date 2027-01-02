// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { shareUsage, useSharing, useUi } from "./state.ts";
import { countUsage } from "./usage.ts";
import { offersUsage, monitorUsage } from "./health.ts";

afterEach(() => {
    shareUsage(false);
    useUi.setState({ dialog: undefined });
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

it("counts opens and reach separately, discards pending data on opt-out and sends no state values", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T12:00Z"));
    const send = vi.fn(() => true);
    shareUsage(false);
    const stop = countUsage(send);
    useUi.setState({ selected: "private" });
    vi.advanceTimersByTime(60000);
    expect(send).not.toHaveBeenCalled();
    shareUsage(true);
    const search = () => useUi.setState({ dialog: "search", search: { query: "private", here: false } });
    search();
    useUi.setState({ dialog: undefined, results: { query: "private", here: false, convo: "private" } });
    search();
    vi.advanceTimersByTime(60000);
    expect(send).toHaveBeenCalledExactlyOnceWith('{"search":[2,1],"active":[1,1],"result":[1,1]}');
    useUi.setState({ dialog: undefined });
    search();
    vi.advanceTimersByTime(60000);
    expect(send).toHaveBeenLastCalledWith('{"search":[1,0]}');
    useUi.setState({ dialog: "palette" });
    shareUsage(false);
    vi.advanceTimersByTime(60000);
    expect(send).toHaveBeenCalledTimes(2);
    stop();
});

it("keeps counts while they can't be sent, but not past the UTC day", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-02T12:00Z"));
    const send = vi.fn(() => false);
    shareUsage(true);
    const stop = countUsage(send);
    useUi.setState({ dialog: "palette" });
    vi.advanceTimersByTime(60000);
    send.mockReturnValue(true);
    vi.advanceTimersByTime(120000);
    expect(send.mock.calls).toEqual(Array.from({ length: 2 }, () => ['{"palette":[1,1],"active":[1,1]}']));
    useUi.setState({ dialog: "settings" });
    vi.setSystemTime(new Date("2026-01-03T00:00Z"));
    vi.advanceTimersByTime(60000);
    expect(send).toHaveBeenCalledTimes(2);
    stop();
});

it("only offers the switch on the hosted build outside automation", () => {
    vi.stubGlobal("__REPORT_PATH__", null);
    vi.stubGlobal("location", { origin: "https://beepette.app" });
    const sendBeacon = vi.fn(() => true);
    vi.stubGlobal("navigator", { webdriver: false, onLine: true, sendBeacon });
    expect(offersUsage()).toBe(false);
    vi.stubGlobal("__REPORT_PATH__", "/_reports/app/0123abcd");
    expect(offersUsage()).toBe(true);
    vi.useFakeTimers();
    shareUsage(true);
    const stop = monitorUsage();
    useUi.setState({ dialog: "new" });
    vi.advanceTimersByTime(60000);
    stop?.();
    expect(sendBeacon).toHaveBeenCalledExactlyOnceWith("/_reports/usage", '{"newChat":[1,1],"active":[1,1]}');
    vi.stubGlobal("navigator", { webdriver: true });
    expect(offersUsage()).toBe(false);
});

it("defaults to sharing and follows a saved opt-out across tabs", () => {
    const key = "beepette-share-usage";
    localStorage.removeItem(key);
    window.dispatchEvent(new StorageEvent("storage", { key }));
    expect(useSharing.getState()).toBe(true);
    shareUsage(false);
    expect(localStorage.getItem(key)).toBe("no");
    useSharing.setState(true);
    window.dispatchEvent(new StorageEvent("storage", { key }));
    expect(useSharing.getState()).toBe(false);
});

it("starts off where the browser asks not to share data, until the person turns it on", () => {
    const read = () => {
        window.dispatchEvent(new StorageEvent("storage", { key: "beepette-share-usage" }));
        return useSharing.getState();
    };
    vi.stubGlobal("navigator", { globalPrivacyControl: true });
    localStorage.clear();
    expect(read()).toBe(false);
    shareUsage(true);
    expect(read()).toBe(true);
});
