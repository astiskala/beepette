/** @file Finds a message in the open chat and goes to it. */

import { useEffect, useRef, type RefObject } from "react";
import type { Conversation } from "../domain/inbox.ts";
import type { Message } from "../domain/types.ts";
import { useUi } from "./state.ts";

/** Names a message together with its chat, since a merged chat shows messages from several. */
export const rowId = (m: { chatId: string; id: string }) => `${m.chatId}/${m.id}`;

/** Stops looking for a message, and says why. */
const giveUp = (text: string) => useUi.getState().set({ target: undefined, toast: { text } });

/** The messages that are loaded, and a way to load more. */
interface Loaded {
    messages: Message[];
    hasOlder: boolean;
    loading: boolean;
    failed: boolean;
    loadOlder: () => void;
}

/** Goes to a search result in the open chat, loading older messages until it is there. */
export function useTarget(
    c: Conversation,
    { messages, hasOlder, loading, failed, loadOlder }: Loaded,
    box: RefObject<HTMLDivElement | null>,
    /** Lets go of the end of the chat, which otherwise stays in view. */
    leaveEnd: () => void,
): { id: string | undefined; index: number; searching: boolean } {
    const target = useUi((s) => (c.chats.some((x) => x.id === s.target?.chatId) ? s.target : undefined));
    const id = target && rowId(target);
    const index = id === undefined ? -1 : messages.findIndex((m) => rowId(m) === id);
    const shown = useRef<object | undefined>(undefined);
    useEffect(() => {
        if (!target || shown.current === target) return;
        if (index < 0 && loading) return;
        if (index >= 0) {
            shown.current = target;
            leaveEnd();
            const row = box.current?.querySelector<HTMLElement>(`[data-msg="${CSS.escape(rowId(target))}"]`);
            row?.focus({ preventScroll: true });
            row?.scrollIntoView({ block: "center" });
        } else if (failed) giveUp("Couldn't load older messages. Try again.");
        else if (hasOlder) loadOlder();
        else giveUp("That message is no longer in this chat.");
    }, [target, index, loading, failed, hasOlder, loadOlder, box, leaveEnd]);
    return { id, index, searching: !!target && index < 0 };
}
