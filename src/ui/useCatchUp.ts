import { useEffect, useRef } from "react";
import type { Conversation } from "../domain/inbox.ts";
import { noteUnread } from "./actions.ts";
import { useSnapshot, useSource } from "./data.ts";

/**
 * Moves the "New messages" line of the open chat to what came while Beepette caught up. Someone may have been reading
 * the older messages, and would otherwise not see where the new ones begin.
 */
export function useCatchUp(c: Conversation): void {
    const source = useSource();
    const live = useSnapshot().status.kind === "live";
    const behind = useRef(!live);
    useEffect(() => {
        // The count of an encrypted chat only grows as its messages are unlocked, which takes a moment longer.
        if (live && behind.current && c.unread) noteUnread(c, (x) => source.page(x.id).unread ?? x.unread);
        behind.current = !live;
    }, [live, c, source]);
}
