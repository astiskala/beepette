/** @file Finds a message in the open chat and goes to it. */

import { useEffect, useRef, type RefObject } from "react";
import type { Conversation } from "../domain/inbox.ts";
import type { Message } from "../domain/types.ts";
import { useUi, type Target } from "./state.ts";

/** Names a message together with its chat, since a merged chat shows messages from several. */
export const rowId = (m: { chatId: string; id: string }) => `${m.chatId}/${m.id}`;

/** Restoring a scroll position doesn't pick a message, even if it uses one as an anchor. */
const marked = (target: Target | undefined) => (target?.top === undefined && !target?.end ? target : undefined);

/** Only the message the timeline marks is current in a list. Resolve queued edits only for the open chat. */
export function useCurrentMessage(c: Conversation | undefined, chatId: string, messageId: () => string): boolean {
    const target = useUi((s) => (c && s.selected === c.id ? marked(s.target) : undefined));
    return target?.chatId === chatId && target.id === messageId();
}

/** Stops looking for a message, and says why. */
const giveUp = (text: string) => useUi.getState().set({ target: undefined, toast: { text } });

/** The messages that are loaded, and a way to load more. */
export interface Loaded {
    messages: Message[];
    hasOlder: boolean;
    loading: boolean;
    failed: boolean;
    loadOlder: () => void;
}

/**
 * Goes to a message in the open chat, loading older ones until it is there. When the person goes back to where they were,
 * it takes the place on screen that it had, without a mark or the focus.
 */
export function useTarget(
    c: Conversation,
    { messages, hasOlder, loading, failed, loadOlder }: Loaded,
    box: RefObject<HTMLDivElement | null>,
    /** Lets go of the end of the chat, which otherwise stays in view. */
    leaveEnd: () => void,
    goToEnd: () => void,
): { id: string | undefined; index: number; searching: boolean } {
    const target = useUi((s) => (c.chats.some((x) => x.id === s.target?.chatId) ? s.target : undefined));
    const id = target && rowId(target);
    const index = id === undefined ? -1 : messages.findIndex((m) => rowId(m) === id);
    const shown = useRef<object | undefined>(undefined);
    useEffect(() => {
        if (!target || shown.current === target) return;
        if (target.end) {
            shown.current = target;
            goToEnd();
            return;
        }
        if (index < 0 && loading) return;
        if (index >= 0) {
            shown.current = target;
            leaveEnd();
            const el = box.current;
            const row = el?.querySelector<HTMLElement>(`[data-msg="${CSS.escape(rowId(target))}"]`);
            if (!el || !row) return;
            if (target.top !== undefined) {
                el.scrollBy(0, row.getBoundingClientRect().top - el.getBoundingClientRect().top - target.top);
                return;
            }
            row.focus({ preventScroll: true });
            row.scrollIntoView({ block: "center" });
        } else if (failed) giveUp("Couldn't load older messages. Try again.");
        else if (hasOlder) loadOlder();
        else if (target.top !== undefined) useUi.setState({ target: undefined });
        else giveUp("That message is no longer in this chat.");
    }, [target, index, loading, failed, hasOlder, loadOlder, box, leaveEnd, goToEnd]);
    return { id: marked(target) ? id : undefined, index, searching: !!target && !target.end && index < 0 };
}
