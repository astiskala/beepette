/** @file Decides which chats may raise a notification, and notices when one has something new. */

import type { Conversation } from "./inbox.ts";

/**
 * Whether a chat may raise a notification: it holds something unread that the person hasn't silenced, or that mentions
 * them. A snoozed chat stays quiet even then, because they asked not to see it before its time. `requests` lets message
 * requests through.
 */
export function worthAlert(c: Conversation, requests: boolean): boolean {
    const quiet = c.muted || c.lowPriority || (c.aside && !(requests && c.aside === "request"));
    return c.unread > 0 && !c.archived && !c.snoozedUntil && (!quiet || c.mentions > 0);
}

/**
 * Chats worth a notification in which something happened after `since`, and after the moment `before` holds for them.
 */
export function newlyActive(
    before: ReadonlyMap<string, number>,
    now: readonly Conversation[],
    since: number,
    requests: boolean,
): Conversation[] {
    return now.filter((c) => worthAlert(c, requests) && c.lastActivity > Math.max(since, before.get(c.id) ?? 0));
}

/** When each conversation last had a message, to tell later which ones have a new one. */
export const activity = (all: readonly Conversation[]): Map<string, number> =>
    new Map(all.map((c) => [c.id, c.lastActivity]));
