import { afterEach, expect, it, vi } from "vitest";
import { fault } from "../source/health.ts";
import { monitor } from "./health.ts";

afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

it("sends just a category, suppresses bursts and never interferes with the app", () => {
    vi.useFakeTimers();
    const sendBeacon = vi.fn();
    const path = "/_reports/app/0123abcd";
    vi.stubGlobal("__REPORT_PATH__", path);
    vi.stubGlobal("location", { origin: "https://beepette.app" });
    vi.stubGlobal("window", new EventTarget());
    const browser = { onLine: false, sendBeacon };
    vi.stubGlobal("navigator", browser);
    monitor();
    fault("storage");
    browser.onLine = true;
    fault("crypto");
    fault("crypto");
    expect(sendBeacon.mock.calls).toEqual([[path, "crypto"]]);
    sendBeacon.mockImplementation(() => {
        throw new Error("offline");
    });
    expect(() => fault("storage")).not.toThrow();
});
