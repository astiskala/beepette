/** @file The threads among the messages that search keeps, and which of them have to do with the person. */

import type { Entry } from "./findable.ts";
import { threadId } from "./threads.ts";

/** What the person has to do with a thread. */
export type Why = "started" | "replied" | "mentioned";

/** A thread as Activity lists it. */
export interface ListedThread {
    /** The chat it is in. Only together with this does the first message name a thread. */
    chatId: string;
    /** The message it started with. */
    root: string;
    /** That message, if it is known. It may be older than what was read, or deleted. */
    first?: Entry;
    /** The latest reply. */
    last: Entry;
    /** How many replies are known. */
    count: number;
    /** There are no others. */
    complete?: boolean;
    /** How many of the replies are known to be unread. */
    fresh: number;
    /** Missing for a thread that the person has nothing to do with. */
    why?: Why;
    /** The reply that disappears next. */
    ending?: Entry;
}

/** What the replies of a thread tell. */
type Found = Omit<ListedThread, "why" | "first"> & { started: boolean; replied: boolean; mentioned: boolean };

/** Looks up one message that may be shown, and whether it mentions the person. */
type Look = (chatId: string, id: string) => { entry: Entry; mention: boolean } | undefined;

/** Sorts messages into threads. They have to come newest first. */
export class ThreadList {
    private readonly found = new Map<string, Found>();

    /** Takes in a message that may be shown. */
    add(e: Entry, { mention, fresh }: { mention: boolean; fresh: boolean }): void {
        if (e.thread === undefined) return;
        const id = threadId(e.chatId, e.thread);
        const t = this.found.get(id) ?? {
            ...{ chatId: e.chatId, root: e.thread, last: e, count: 0, fresh: 0 },
            ...{ started: false, replied: false, mentioned: false },
        };
        t.count++;
        if (fresh) t.fresh++;
        // A reply can say whose message it answers, even if that one isn't kept.
        t.started ||= !!e.answers && e.to === e.thread;
        t.replied ||= !!e.mine;
        t.mentioned ||= mention;
        if (e.until !== undefined && e.until < (t.ending?.until ?? Infinity)) t.ending = e;
        this.found.set(id, t);
    }

    /** The threads that have to do with the person, or all of them, with the latest reply first. */
    list(every: boolean, look: Look): ListedThread[] {
        return [...this.found.values()].flatMap(({ started, replied, mentioned, ...t }) => {
            const start = look(t.chatId, t.root);
            const why =
                started || start?.entry.mine
                    ? "started"
                    : replied
                      ? "replied"
                      : mentioned || start?.mention
                        ? "mentioned"
                        : undefined;
            if (!why && !every) return [];
            return { ...t, ...(start ? { first: start.entry } : {}), ...(why ? { why } : {}) };
        });
    }
}
