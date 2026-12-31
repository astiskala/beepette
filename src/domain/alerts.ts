/** @file Decides which chats may raise a notification, and notices when one has something new. */

import type { Conversation } from "./inbox.ts";
import type { Chat } from "./types.ts";

/** What someone wants notifications about: everything, direct chats and mentions, or only mentions. */
export type Wanted = "all" | "direct" | "mentions";

/** What may raise a notification on this device, beside what Beeper says about each chat. */
export interface AlertRules {
    wanted: Wanted;
    /** Lets message requests through. */
    requests: boolean;
    /** The ids of networks that never notify. */
    silent: readonly string[];
    networkOf: (chat: Chat) => string | undefined;
}

/** When each chat last had a message, and how many mentions were unread, to tell later what is new. */
export type Seen = ReadonlyMap<string, { at: number; mentions: number }>;

/** Whether only a mention may notify, since the person silenced the rest. */
function onlyMentions(c: Conversation, { wanted, requests }: AlertRules): boolean {
    const quiet = c.muted || c.lowPriority || (c.aside && !(requests && c.aside === "request"));
    return !!quiet || wanted === "mentions" || (wanted === "direct" && c.group);
}

/**
 * Whether one chat of a conversation may raise a notification: it holds something unread that the person hasn't
 * silenced, or that mentions them. A snoozed chat stays quiet even then, because they asked not to see it before its
 * time.
 */
export function worthAlert(c: Conversation, chat: Chat, rules: AlertRules): boolean {
    if (!chat.unread || c.archived || c.snoozedUntil || rules.silent.includes(rules.networkOf(chat) ?? "")) {
        return false;
    }
    return chat.mentions > 0 || !onlyMentions(c, rules);
}

/**
 * The chat of a conversation to notify about, if something worth it happened there after `since` and after what was
 * seen. Where only mentions count, that is another mention, not just another message.
 */
export function newIn(c: Conversation, seen: Seen, since: number, rules: AlertRules): Chat | undefined {
    const few = onlyMentions(c, rules);
    return c.chats
        .filter((chat) => {
            const before = seen.get(chat.id);
            const news = few ? chat.mentions > (before?.mentions ?? 0) : chat.lastActivity > (before?.at ?? 0);
            return news && chat.lastActivity > since && worthAlert(c, chat, rules);
        })
        .toSorted((a, b) => b.lastActivity - a.lastActivity)[0];
}

/** What there is now, to compare with later. */
export const seenIn = (all: readonly Conversation[]): Seen =>
    new Map(all.flatMap((c) => c.chats.map((x) => [x.id, { at: x.lastActivity, mentions: x.mentions }] as const)));
