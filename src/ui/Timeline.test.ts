// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { Conversation } from "../domain/inbox.ts";
import type { Chat } from "../domain/types.ts";
import type { MessagePage, Snapshot, Source } from "../source/source.ts";
import { InboxContext, SourceContext, useBuildInbox } from "./data.ts";
import { noteSent } from "./sending.ts";
import { Timeline } from "./Timeline.tsx";

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

it("goes to the end when the person sends, before the message itself is there", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(5000);
    const chat = { id: "a", route: { state: "clear", accountId: "w" } } as Chat;
    const known: Partial<Conversation> = { id: "a", name: "Dana", chats: [chat] };
    const c = known as Conversation;
    const status = { kind: "live", text: "" } as const;
    const snapshot: Snapshot = { networks: [], accounts: [], chats: [], merged: [], changes: "on", status };
    const page: MessagePage = { messages: [], hasOlder: false, loading: false };
    const source: Partial<Source> = { subscribe: () => () => undefined, snapshot: () => snapshot, page: () => page };
    const el = document.createElement("div");
    const root = createRoot(el);
    const Page = () => createElement(InboxContext, { value: useBuildInbox() }, createElement(Timeline, { c }));
    act(() => root.render(createElement(SourceContext, { value: source as Source }, createElement(Page))));
    const log = el.querySelector("[role=log]");
    if (!log) throw new Error("No messages");
    log.scrollTop = 1000;
    act(() => void log.dispatchEvent(new Event("scroll")));
    noteSent(c, chat);
    expect(log.scrollTop).toBe(5000);
    act(() => root.unmount());
});
