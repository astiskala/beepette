/**
 * @file Turns chats and merged chats into the rows of the inbox: what belongs in each view, in which order, and how
 * unread chats and searches by name are counted and ranked.
 */

import { fold } from "./text.ts";
import {
    BEEPER,
    type Account,
    type Aside,
    type Chat,
    type Label,
    type MergedChat,
    type Network,
    type Participant,
    type Progress,
    type Reminder,
} from "./types.ts";

/** A row in the list: a single chat, or a merged chat and its members. */
export interface Conversation {
    id: string;
    name: string;
    picture?: string;
    merged: boolean;
    /** A merged chat that can't be changed here. */
    fixed: boolean;
    group: boolean;
    /** Never empty. Newest activity first. */
    chats: [Chat, ...Chat[]];
    /** Members the merged chat names but this client cannot see. */
    missing: number;
    networkIds: string[];
    pinOrder?: number;
    archived: boolean;
    lowPriority: boolean;
    aside?: Aside;
    muted: boolean;
    /** Out of the inbox until then. */
    snoozedUntil?: number;
    /** The first reminder in it. */
    remindAt?: number;
    /** Ids of the labels it carries. */
    labels: string[];
    unread: number;
    markedUnread: boolean;
    mentions: number;
    lastActivity: number;
    preview: string;
    /** That of the chat whose preview shows. */
    progress?: Progress;
}

/** A part of the inbox that can be shown on its own. Activity and the outbox list messages, and the others chats. */
export type View = "inbox" | "low" | "snoozed" | "requests" | "archive" | "outbox" | "activity";

/** The networks and accounts, by id, to look up what a chat belongs to. */
export interface Directory {
    networks: Map<string, Network>;
    accounts: Map<string, Account>;
}

/** What the person set in Beeper beside the chats themselves. */
export interface Marks {
    labels: Label[];
    reminders: Reminder[];
}

/** The network that a chat is on. Undefined when its route isn't certain. */
export function networkIdOf(chat: Chat, accounts: Directory["accounts"]): string | undefined {
    return chat.route.state === "clear" ? accounts.get(chat.route.accountId)?.networkId : undefined;
}

/** A merged chat is snoozed as a whole, or while all its chats are. */
function snoozeOf(chats: Chat[], own: number | undefined): number | undefined {
    const first = Math.min(...chats.map((c) => c.snoozedUntil ?? 0));
    return own ?? (first || undefined);
}

/** Adds a conversation's labels and its next reminder. */
function marked(c: Conversation, { labels, reminders }: Marks): Conversation {
    const ids = [c.id, ...c.chats.map((x) => x.id)];
    const due = reminders.filter((r) => ids.includes(r.chatId)).map((r) => r.at);
    return {
        ...c,
        labels: labels.filter((l) => l.chatIds.some((id) => ids.includes(id))).map((l) => l.id),
        ...(due.length ? { remindAt: Math.min(...due) } : {}),
    };
}

/** Makes one conversation out of a chat, or out of all the chats that are merged into it. */
function toConversation(
    id: string,
    name: string,
    merged: boolean,
    chats: [Chat, ...Chat[]],
    missing: number,
    dir: Directory,
    snoozed?: number,
): Conversation {
    const sorted = chats.toSorted((a, b) => b.lastActivity - a.lastActivity) as [Chat, ...Chat[]];
    const pins = chats.map((c) => c.pinOrder).filter((p) => p !== undefined);
    const aside = pins.length === 0 && chats.every((c) => c.aside) ? sorted[0].aside : undefined;
    const snoozedUntil = snoozeOf(chats, snoozed);
    const picture = chats.find((c) => c.picture)?.picture;
    const total = (f: (c: Chat) => number) => chats.reduce((n, c) => n + f(c), 0);
    return {
        id,
        name,
        ...(picture ? { picture } : {}),
        merged,
        fixed: false,
        group: chats.some((c) => c.group),
        chats: sorted,
        missing,
        networkIds: [...new Set(sorted.map((c) => networkIdOf(c, dir.accounts)).filter((n) => n !== undefined))],
        ...(pins.length ? { pinOrder: Math.min(...pins) } : {}),
        // One member coming back to life must bring the whole merged chat back.
        archived: pins.length === 0 && chats.every((c) => c.archived),
        lowPriority: chats.every((c) => c.lowPriority),
        ...(aside ? { aside } : {}),
        muted: chats.every((c) => c.muted),
        ...(snoozedUntil ? { snoozedUntil } : {}),
        labels: [],
        unread: total((c) => c.unread),
        markedUnread: chats.some((c) => c.markedUnread),
        mentions: total((c) => c.mentions),
        lastActivity: sorted[0].lastActivity,
        preview: sorted[0].preview,
        ...(sorted[0].progress ? { progress: sorted[0].progress } : {}),
    };
}

/**
 * Turns chats and merged chats into the conversations to list. A chat that is part of a merged one isn't listed
 * twice.
 */
export function buildConversations(
    chats: Chat[],
    merged: MergedChat[],
    dir: Directory,
    marks: Marks = { labels: [], reminders: [] },
): Conversation[] {
    const byId = new Map(chats.map((c) => [c.id, c]));
    const taken = new Set<string>();
    const out: Conversation[] = [];
    for (const m of merged) {
        // A chat belongs to one merged chat at most. The first one listed keeps it.
        const ids = [...new Set(m.chatIds)];
        const members = ids
            .filter((id) => !taken.has(id))
            .map((id) => byId.get(id))
            .filter((c) => c !== undefined);
        const [first, ...rest] = members;
        if (!first) continue;
        for (const c of members) taken.add(c.id);
        const c = toConversation(
            m.id,
            m.name || first.name,
            true,
            [first, ...rest],
            ids.length - members.length,
            dir,
            m.snoozedUntil,
        );
        out.push({ ...c, ...(m.picture ? { picture: m.picture } : {}), fixed: m.fixed === true });
    }
    for (const c of chats) if (!taken.has(c.id)) out.push(toConversation(c.id, c.name, false, [c], 0, dir));
    return out.map((c) => marked(c, marks));
}

/** Two members whose pictures stand for a group that has none, as in Beeper's own apps. */
export function membersShown(c: Conversation): Participant[] {
    if (!c.group || c.picture) return [];
    const seen = c.chats[0].participants.filter((p) => p.role === "person" && p.picture).slice(0, 2);
    return seen.length === 2 ? seen : [];
}

/** Whether a conversation has new messages, or was marked as unread by hand. */
export const isUnread = (c: Conversation): boolean => c.unread > 0 || c.markedUnread;

/** Whether a conversation belongs in a part of the inbox. */
function inView(c: Conversation, view: View): boolean {
    switch (view) {
        case "inbox":
            return !c.archived && !c.lowPriority && !c.snoozedUntil;
        case "low":
            return !c.archived && c.lowPriority;
        case "snoozed":
            return !c.archived && !!c.snoozedUntil;
        case "requests":
            return !c.archived && c.aside === "request";
        case "archive":
            return c.archived;
        case "outbox":
        case "activity":
            return false;
    }
}

/** Whether a part of the inbox lists messages, and not chats. */
export const listsMessages = (view: View): boolean => view === "outbox" || view === "activity";

/** Only one network or one label. */
export interface Scope {
    network?: string | undefined;
    label?: string | undefined;
}

/** The conversations to list, with the pinned ones apart. */
export interface ListResult {
    pinned: Conversation[];
    rest: Conversation[];
}

/**
 * Picks and sorts the conversations of a view.
 * Chats set aside stay out of the inbox, and show in the archive or low priority if they are there too. Message
 * requests have a list of their own. Hidden chats show under their network, since they have no other place.
 */
export function listFor(all: Conversation[], view: View, { network, label }: Scope = {}): ListResult {
    const out = view === "inbox";
    const shown = all.filter((c) => {
        if (!inView(c, view)) return false;
        if (label) return c.labels.includes(label);
        if (network) return c.networkIds.includes(network) && (c.aside !== "request" || !out);
        return !c.aside || !out;
    });
    const newest = (a: Conversation, b: Conversation) => b.lastActivity - a.lastActivity || a.id.localeCompare(b.id);
    return {
        pinned: shown
            .filter((c) => c.pinOrder !== undefined)
            .toSorted((a, b) => (a.pinOrder ?? 0) - (b.pinOrder ?? 0) || newest(a, b)),
        rest: shown.filter((c) => c.pinOrder === undefined).toSorted(newest),
    };
}

/**
 * Counts the unread chats of the inbox, in total and for each network and label. Muted chats and chats set aside still
 * show their own count but never add to a total.
 */
export function unreadTotals(all: Conversation[]): {
    all: number;
    byNetwork: Map<string, number>;
    byLabel: Map<string, number>;
} {
    const byNetwork = new Map<string, number>();
    const byLabel = new Map<string, number>();
    let count = 0;
    for (const c of all) {
        if (c.muted || c.aside || !isUnread(c) || !inView(c, "inbox")) continue;
        count++;
        for (const n of c.networkIds) byNetwork.set(n, (byNetwork.get(n) ?? 0) + 1);
        for (const l of c.labels) byLabel.set(l, (byLabel.get(l) ?? 0) + 1);
    }
    return { all: count, byNetwork, byLabel };
}

/** Ranks name matches: start of name, start of a word, then anywhere. Archived chats come last in each group. */
export function searchConversations(all: Conversation[], query: string, limit = 50): Conversation[] {
    const q = fold(query.trim());
    if (!q) {
        return [...all]
            .filter((c) => !c.archived)
            .toSorted((a, b) => b.lastActivity - a.lastActivity)
            .slice(0, limit);
    }
    const scored: [number, Conversation][] = [];
    for (const c of all) {
        const n = fold(c.name);
        const at = n.indexOf(q);
        if (at < 0) continue;
        const inWord = /[\p{L}\p{N}]/u.test(n.charAt(at - 1));
        const rank = at && (inWord ? 2 : 1);
        scored.push([rank * 2 + (c.archived ? 1 : 0), c]);
    }
    return scored
        .toSorted((a, b) => a[0] - b[0] || b[1].lastActivity - a[1].lastActivity)
        .slice(0, limit)
        .map(([, c]) => c);
}

/** Chats a message can be forwarded to: any that can be written to, the latest first or those with that name. */
export const forwardOptions = (all: Conversation[], query: string): Conversation[] =>
    searchConversations(
        all.filter((c) => !c.aside && c.chats.some((x) => x.route.state === "clear")),
        query,
    );

/**
 * Whether a chat can be part of a merged one. Beeper merges direct chats only. That it takes one of its own, with no
 * network behind it, is unconfirmed, and a wrong guess could break the merged chat in every app.
 */
export const mergeable = (c: Chat): boolean =>
    !c.group && !c.aside && c.route.state === "clear" && c.route.accountId !== BEEPER;
/** Whether a conversation can be merged with others. */
export const canMerge = (c: Conversation): boolean => !c.merged && c.chats.every(mergeable);

/** A name without differences in case, accents or spacing, to compare it with another. */
const plain = (name: string) => fold(name).replaceAll(/\s+/g, " ").trim();

/** Chats to offer for a merge. Someone's other chats usually carry the same name, so those come first. */
export function mergeOptions(all: Conversation[], name: string, without: string[], query: string): Conversation[] {
    const options = all.filter((c) => canMerge(c) && !without.includes(c.id));
    if (query.trim()) return searchConversations(options, query);
    const same = options.filter((c) => plain(c.name) === plain(name));
    return [...same, ...searchConversations(options, "").filter((c) => !same.includes(c))];
}
