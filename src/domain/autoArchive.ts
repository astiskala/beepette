import { isUnread, type Conversation } from "./inbox.ts";

/** After how many milliseconds chats leave the inbox by themselves. Zero means never. */
export interface ArchiveRules {
    /** Since the person had the last word. */
    answered: number;
    /** Since anything happened, whoever wrote last. */
    quiet: number;
}

/** Whether a conversation sits in the inbox itself. A pin keeps it there, and the others have a place of their own. */
const inInbox = (c: Conversation): boolean =>
    !c.archived && !c.lowPriority && !c.aside && !c.snoozedUntil && c.pinOrder === undefined;

/** The last message of a conversation. Undefined while any of its chats could hold a newer one that isn't known. */
function lastMessage(c: Conversation): { at: number; mine: boolean } | undefined {
    if (c.missing || c.chats.some((x) => x.lastMessage === undefined)) return undefined;
    const known = c.chats.flatMap((x) => (typeof x.lastMessage === "object" ? x.lastMessage : []));
    return known.toSorted((a, b) => b.at - a.at)[0];
}

/**
 * Whether a conversation may be archived by itself now. Anything unread stays, and so does a chat with a reminder.
 * `returned` is when it last came back to the inbox without anything new in it. Somebody wanted to see it there, so
 * having answered it earlier no longer counts, and the quiet time starts again.
 */
export function isDue(c: Conversation, rules: ArchiveRules, now: number, returned = 0): boolean {
    if (!inInbox(c) || isUnread(c) || c.mentions || c.remindAt !== undefined) return false;
    const last = lastMessage(c);
    if (!last) return false;
    const since = Math.max(last.at, c.lastActivity);
    if (rules.quiet > 0 && now - Math.max(since, returned) >= rules.quiet) return true;
    return rules.answered > 0 && last.mine && returned <= since && now - since >= rules.answered;
}

/** What to remember of each conversation, to notice later that it came back. */
export type Places = ReadonlyMap<string, { here: boolean; activity: number }>;

/** Where every conversation is now. */
export const placesNow = (all: readonly Conversation[]): Places =>
    new Map(all.map((c) => [c.id, { here: inInbox(c), activity: c.lastActivity }]));

/** Conversations that came back to the inbox though nothing happened in them: moved by hand, unpinned or snoozed until now. */
export const cameBack = (before: Places, now: Places): string[] =>
    [...now].flatMap(([id, { here, activity }]) => {
        const old = before.get(id);
        return old && !old.here && here && old.activity === activity ? [id] : [];
    });
