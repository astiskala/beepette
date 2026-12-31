// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { copy } from "./messageTools.ts";
import { useUi } from "./state.ts";

afterEach(() => {
    vi.restoreAllMocks();
    useUi.setState({ toast: undefined });
});

it("says so when the browser doesn't let a message be copied", async () => {
    const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValueOnce();
    await copy("Hello");
    expect([write.mock.calls, useUi.getState().toast]).toEqual([[["Hello"]], undefined]);
    write.mockRejectedValueOnce(new DOMException("Not focused", "NotAllowedError"));
    await copy("Hello");
    expect(useUi.getState().toast?.text).toBe("Your browser didn't allow copying. Try again.");
});
