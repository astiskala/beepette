// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { Conversation } from "../domain/inbox.ts";
import { useUi, type Target } from "./state.ts";
import { useCurrentMessage } from "./useTarget.ts";

it("distinguishes the members of a merged chat and ignores scroll positions", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const before = useUi.getState();
    const box = document.createElement("div");
    const root = createRoot(box);
    const c = { id: "merged" } as Conversation;
    const Row = ({ chatId }: { chatId: string }) => (useCurrentMessage(c, chatId, () => "same") ? chatId : null);
    const show = (target?: Target, selected = c.id) => {
        act(() => useUi.setState({ selected, target }));
        return box.textContent;
    };
    try {
        act(() => root.render(["a", "b"].map((chatId) => createElement(Row, { key: chatId, chatId }))));
        const message = { chatId: "a", id: "same" };
        expect(show(message)).toBe("a");
        expect(show({ ...message, chatId: "b" })).toBe("b");
        expect(show({ ...message, top: 0 })).toBe("");
        expect(show({ ...message, end: true })).toBe("");
        expect(show(message, "elsewhere")).toBe("");
        expect(show()).toBe("");
    } finally {
        act(() => root.unmount());
        useUi.setState(before, true);
        vi.unstubAllGlobals();
    }
});
