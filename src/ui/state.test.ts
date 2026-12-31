// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useParts, useUi } from "./state.ts";

it("draws a component again only when a part that it reads changes", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const drawn = vi.fn();
    const Shows = () => {
        const { selected, details } = useParts("selected", "details");
        drawn(selected, details);
        return null;
    };
    const root = createRoot(document.createElement("div"));
    act(() => root.render(createElement(Shows)));
    drawn.mockClear();
    act(() => useUi.setState({ drafts: { a: "Hello" } }));
    expect(drawn).not.toHaveBeenCalled();
    act(() => useUi.setState({ selected: "a" }));
    expect(drawn).toHaveBeenCalledExactlyOnceWith("a", false);
    act(() => root.unmount());
    vi.unstubAllGlobals();
});
