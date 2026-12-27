/** @file Activity: the messages of others that mention the person or answer something they wrote. */

import type { About, Entry } from "./findable.ts";
import { peopleIn } from "./mentions.ts";
import type { Body } from "./types.ts";

/** The parts of Activity. */
export type Part = "all" | "mentions" | "replies";

/** What to collect, and how much of it. */
export interface ActivityQuery {
    chatIds: string[];
    part: Part;
    /** The most messages to give. The counts are of all there are. */
    most: number;
    /** How many messages of others are unread in each chat, if any. */
    unread: Record<string, number>;
}

/** One message in Activity. */
export interface Happening {
    entry: Entry;
    mention: boolean;
    reply: boolean;
    /** It is among the unread messages of its chat. */
    fresh: boolean;
}

/** What was collected. */
export interface Collected {
    /** Newest first. */
    items: Happening[];
    counts: Record<Part, number>;
    /** How many are unread in each chat, if any. */
    fresh: Record<string, number>;
    /** How many messages were looked through. */
    count: number;
    /** When the oldest of those was sent. */
    since?: number;
}

/**
 * Whether a message names the person: in its words, or in the list of people that apps send along with them. A name that
 * is only written out never counts, since others may have the same.
 */
export function naming(body: Body, listed: unknown, me: string, reply: boolean): About["names"] {
    const rich = "rich" in body ? (body.rich ?? []) : [];
    if (peopleIn(rich).some((p) => p.id === me)) return "surely";
    if (!Array.isArray(listed) || !listed.includes(me)) return undefined;
    return reply ? "perhaps" : "surely";
}

/** What a message has to do with the person, if anything. `answered` is the message it replies to, if that is known. */
function relation(e: Entry, answered: Entry | undefined): { mention: boolean; reply: boolean } | undefined {
    const reply = !!e.answers || !!answered?.mine;
    const mention = e.names === "surely" || (e.names === "perhaps" && !reply);
    return reply || mention ? { mention, reply } : undefined;
}

/** Collects Activity from messages that come newest first. `find` looks up one message of a chat. */
export function collect(
    newestFirst: Iterable<Entry>,
    find: (chatId: string, id: string) => Entry | undefined,
    { chatIds, part, most, unread }: ActivityQuery,
    now: number,
): Collected {
    const chats = new Set(chatIds);
    const passed = new Map<string, number>();
    const all: Collected = { items: [], counts: { all: 0, mentions: 0, replies: 0 }, fresh: {}, count: 0 };
    for (const entry of newestFirst) {
        const { chatId, to } = entry;
        if (!chats.has(chatId) || (entry.until !== undefined && entry.until <= now)) continue;
        all.count++;
        all.since = entry.at;
        if (entry.mine) continue;
        const newer = passed.get(chatId) ?? 0;
        passed.set(chatId, newer + 1);
        const about = relation(entry, to === undefined ? undefined : find(chatId, to));
        if (!about) continue;
        const { mention, reply } = about;
        const fresh = newer < (unread[chatId] ?? 0);
        all.counts.all++;
        if (mention) all.counts.mentions++;
        if (reply) all.counts.replies++;
        if (fresh) all.fresh[chatId] = (all.fresh[chatId] ?? 0) + 1;
        const fits = part === "all" || (part === "mentions" ? mention : reply);
        if (fits && all.items.length < most) all.items.push({ entry, mention, reply, fresh });
    }
    return all;
}
