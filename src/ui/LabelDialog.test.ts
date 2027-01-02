// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { Source } from "../source/source.ts";
import { InboxContext, SourceContext, type Inbox } from "./data.ts";
import { LabelDialog } from "./LabelDialog.tsx";
import { useUi } from "./state.ts";

afterEach(() => vi.unstubAllGlobals());

it("keeps the new state while the change shows up before its request ends", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const el = document.createElement("div");
    document.body.append(el);
    const root = createRoot(el);
    const request = Promise.withResolvers<undefined>();
    const source = { label: () => request.promise } as unknown as Source;
    const show = (...labels: string[]) => {
        const c = { id: "a", name: "Dara", chats: [{ id: "a" }], labels };
        const inbox = { byId: new Map([["a", c]]), labels: [{ id: "l", name: "Trip", chatIds: [] }] };
        const inside = createElement(InboxContext, { value: inbox as unknown as Inbox }, createElement(LabelDialog));
        act(() => root.render(createElement(SourceContext, { value: source }, inside)));
    };
    const box = () => el.querySelector<HTMLInputElement>('input[type="checkbox"]');
    useUi.setState({ asking: { what: "labels", chatId: "a" } });
    show();
    expect(box()?.checked).toBe(false);
    act(() => box()?.click());
    expect(box()?.checked).toBe(true);
    show("l");
    expect(box()?.checked).toBe(true);
    await act(async () => {
        request.resolve(undefined);
        await request.promise;
    });
    expect(box()?.checked).toBe(true);
    act(() => root.unmount());
    el.remove();
    useUi.setState({ asking: undefined });
});
