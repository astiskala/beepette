/** @file Opens and closes a thread, which takes the place of the details. */

import { threadId } from "../domain/threads.ts";
import type { Message } from "../domain/types.ts";
import { focusComposer } from "./notice.ts";
import { useUi } from "./state.ts";

/** Opens the thread that a message is in, or the one that it started. */
export const openThread = (m: Message): void =>
    useUi.setState({ thread: { chatId: m.chatId, root: m.thread ?? m.id, from: m.id } });

/** Opens the thread of a message, or an empty one, to write in it. */
export function replyInThread(m: Message): void {
    openThread(m);
    // The menu gives the focus back to the message first.
    requestAnimationFrame(() => requestAnimationFrame(() => focusComposer("thread")));
}

/** Whether what is written under this name is on screen, and where: in the open chat or in the open thread. */
export function writingIn(id: string): "chat" | "thread" | undefined {
    const { selected, thread } = useUi.getState();
    if (selected === id) return "chat";
    return thread && threadId(thread.chatId, thread.root) === id ? "thread" : undefined;
}

/** Closes the thread, and gives the focus back to the message it was opened from. */
export function closeThread(): void {
    const { thread } = useUi.getState();
    useUi.setState({ thread: undefined });
    requestAnimationFrame(() => {
        if (!thread || document.activeElement !== document.body) return;
        const id = CSS.escape(`${thread.chatId}/${thread.from}`);
        const log = document.querySelector<HTMLElement>("[role=log]");
        // The chat may be somewhere else by now, and stays there.
        (log?.querySelector<HTMLElement>(`[data-msg="${id}"]`) ?? log)?.focus({ preventScroll: true });
    });
}

/** Shows the details, or hides them. In the place of a thread they always show. */
export const toggleDetails = (): void =>
    useUi.setState((s) => ({ details: !!s.thread || !s.details, thread: undefined }));
