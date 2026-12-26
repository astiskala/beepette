import type { Conversation } from "./inbox.ts";

/**
 * Something unread that the person hasn't silenced, unless it mentions them. A snoozed chat stays quiet even then,
 * because they asked not to see it before its time. `requests` lets message requests through.
 */
export function worthAlert(c: Conversation, requests: boolean): boolean {
    const quiet = c.muted || c.lowPriority || (c.aside && !(requests && c.aside === "request"));
    return c.unread > 0 && !c.archived && !c.snoozedUntil && (!quiet || c.mentions > 0);
}

/** Chats worth a notification that have something new. */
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
