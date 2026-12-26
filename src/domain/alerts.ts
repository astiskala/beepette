import type { Conversation } from "./inbox.ts";

/**
 * Something unread that the person hasn't silenced, unless it mentions them. A snoozed chat stays quiet even then,
 * because they asked not to see it before its time.
 */
export const worthAlert = (c: Conversation): boolean =>
    c.unread > 0 && !c.archived && !c.snoozedUntil && ((!c.muted && !c.lowPriority && !c.aside) || c.mentions > 0);

/** Chats worth a notification that have something new. */
export function newlyActive(
    before: ReadonlyMap<string, number>,
    now: readonly Conversation[],
    since: number,
): Conversation[] {
    return now.filter((c) => worthAlert(c) && c.lastActivity > Math.max(since, before.get(c.id) ?? 0));
}

/** When each conversation last had a message, to tell later which ones have a new one. */
export const activity = (all: readonly Conversation[]): Map<string, number> =>
    new Map(all.map((c) => [c.id, c.lastActivity]));
