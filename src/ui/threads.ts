/** @file Opens and closes a thread, which takes the place of the details. */

import type { Message } from "../domain/types.ts";
import { useUi } from "./state.ts";

/** Opens the thread that a message is in, or the one that it started. */
export const openThread = (m: Message): void =>
    useUi.setState({ thread: { chatId: m.chatId, root: m.thread ?? m.id, from: m.id } });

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
