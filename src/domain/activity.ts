/**
 * @file Activity: the messages of others that mention the person or answer something they wrote, and the threads they
 * have to do with.
 */

import type { About, Entry } from "./findable.ts";
import { peopleIn } from "./mentions.ts";
import { ThreadList, type ListedThread } from "./threadList.ts";
import type { Body } from "./types.ts";

/** The parts of Activity. */
export type Part = "all" | "mentions" | "replies" | "threads";

/** What the page asks for, and how much of it. */
export interface ActivityRequest {
    chatIds: string[];
    part: Part;
    /** The most messages or threads to give. The counts are of all there are. */
    most: number;
    /** Also gives the threads that the person has nothing to do with. */
    everyThread?: boolean;
    /** Which chats have unread messages. */
    unread: string[];
}

/** What to collect from the index. */
export interface ActivityQuery extends Omit<ActivityRequest, "unread"> {
    /**
     * The messages known to be unread, by chat. A number of them wouldn't do: the index misses messages, such as those
     * that can't be decrypted, so counting back from its newest one can reach messages that were read long ago.
     */
    unread: Record<string, string[]>;
}

/** One message in Activity. */
export interface Happening {
    entry: Entry;
    mention: boolean;
    reply: boolean;
    /** It is known to be unread. */
    fresh: boolean;
}

/** What was collected. */
export interface Collected {
    /** Newest first. Empty for the part with the threads. */
    items: Happening[];
    /** The one with the latest reply first. Empty for the other parts. */
    threads: ListedThread[];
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

/** Whether a message belongs in a part of Activity. The part with the threads lists no messages. */
const isIn = (part: Part, { mention, reply }: Happening): boolean =>
    part === "all" || (part === "mentions" && mention) || (part === "replies" && reply);

/** Counts a message that has to do with the person. */
function tally({ counts, fresh }: Collected, h: Happening): void {
    counts.all++;
    if (h.mention) counts.mentions++;
    if (h.reply) counts.replies++;
    if (h.fresh) fresh[h.entry.chatId] = (fresh[h.entry.chatId] ?? 0) + 1;
}

/** Collects Activity from messages that come newest first. `find` looks up one message of a chat. */
export function collect(
    newestFirst: Iterable<Entry>,
    find: (chatId: string, id: string) => Entry | undefined,
    { chatIds, part, most, unread, everyThread = false }: ActivityQuery,
    now: number,
): Collected {
    const chats = new Set(chatIds);
    const waiting = new Map(Object.entries(unread).map(([id, messages]) => [id, new Set(messages)]));
    const all: Collected = {
        items: [],
        threads: [],
        fresh: {},
        count: 0,
        counts: { all: 0, mentions: 0, replies: 0, threads: 0 },
    };
    const threads = new ThreadList();
    const lasts = (e: Entry) => e.until === undefined || e.until > now;
    const about = (e: Entry) =>
        e.mine ? undefined : relation(e, e.to === undefined ? undefined : find(e.chatId, e.to));
    for (const entry of newestFirst) {
        const { chatId } = entry;
        if (!chats.has(chatId) || !lasts(entry)) continue;
        all.count++;
        all.since = entry.at;
        const relates = about(entry);
        const fresh = !entry.mine && !!waiting.get(chatId)?.has(entry.id);
        threads.add(entry, { mention: !!relates?.mention, fresh });
        if (!relates) continue;
        const happening = { entry, ...relates, fresh };
        tally(all, happening);
        if (isIn(part, happening) && all.items.length < most) all.items.push(happening);
    }
    const listed = threads.list(everyThread, (chatId, id) => {
        const e = find(chatId, id);
        return e && lasts(e) ? { entry: e, mention: !!about(e)?.mention } : undefined;
    });
    all.counts.threads = listed.length;
    if (part === "threads") all.threads = listed.slice(0, most);
    return all;
}
