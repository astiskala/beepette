/** @file Narrows an open chat list to direct chats or groups, and to chats that are unread, wait for an answer or hold a draft. */

import { isUnread, type Conversation, type ListResult } from "./inbox.ts";

/** Narrows whichever list is open. The two parts work together, as in direct chats that wait for an answer. */
export interface Filter {
    who?: "direct" | "groups" | undefined;
    what?: "unread" | "unanswered" | "drafts" | undefined;
}

/** Whether someone else wrote last. A reaction is no answer, and a chat whose newest message isn't known stays out. */
export function isUnanswered(c: Conversation): boolean {
    const newest = c.chats
        .flatMap(({ lastMessage: m }) => (m && m !== "none" ? [m] : []))
        .reduce<{ at: number; mine: boolean } | undefined>((a, b) => (a && a.at >= b.at ? a : b), undefined);
    return newest?.mine === false;
}

/**
 * Leaves only the conversations that pass the filter. `drafts` holds the ids of those with an unsent text. `openId`
 * keeps the chat being read in the list, though opening it marked it read or a reply answered it.
 */
export function narrow(
    { pinned, rest }: ListResult,
    { who, what }: Filter,
    drafts: ReadonlySet<string>,
    openId?: string,
): ListResult {
    const waits = (c: Conversation) => {
        if (what === "drafts") return drafts.has(c.id);
        return what === "unread" ? isUnread(c) : isUnanswered(c);
    };
    const passes = (c: Conversation) =>
        (!who || c.group === (who === "groups")) && (!what || c.id === openId || waits(c));
    return { pinned: pinned.filter(passes), rest: rest.filter(passes) };
}

/** One list in the order of these ids. A pin says nothing about them. Others follow, such as the open chat. */
export function inOrder({ pinned, rest }: ListResult, ids: string[]): ListResult {
    const at = new Map(ids.map((id, i) => [id, i]));
    const place = (c: Conversation) => at.get(c.id) ?? ids.length;
    return { pinned: [], rest: [...pinned, ...rest].toSorted((a, b) => place(a) - place(b)) };
}
