// @vitest-environment happy-dom
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { RowGuard } from "./RowGuard.tsx";

it("shows the other messages when one can't be drawn, and tries again once it changes", () => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const Bad = ({ works }: { works: boolean }): ReactElement => {
        if (!works) throw new Error("odd message");
        return createElement("p", null, "Fine now");
    };
    const box = document.createElement("div");
    const root = createRoot(box);
    const row = (key: number, of: string, children: ReactElement | string) =>
        createElement(RowGuard, { key, of, children });
    const draw = (works: boolean) => {
        act(() => {
            root.render([row(1, works ? "new" : "old", createElement(Bad, { works })), row(2, "b", "Hello")]);
        });
    };
    draw(false);
    expect(box.textContent).toBe("This message can't be shown. Open it in Beeper.Hello");
    draw(true);
    expect(box.textContent).toBe("Fine nowHello");
});
