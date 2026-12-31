import { naming, type ActivityRequest } from "../domain/activity.ts";
import { entryOf, type Narrow } from "../domain/findable.ts";
import { SearchIndex } from "../domain/search.ts";
import type { Message } from "../domain/types.ts";
import type { Activity, Coverage, Found, SearchCare } from "../source/source.ts";
import { ME } from "./invented.ts";

/** How the demo's messages relate to the person. */
const aboutMe = ({ replyTo, body, thread }: Message) => {
    const names = naming(body, undefined, ME, false);
    return { ...(replyTo ? { to: replyTo.id } : {}), ...(names ? { names } : {}), ...(thread ? { thread } : {}) };
};

/** How long the demo pretends to read a chat, in milliseconds. */
const PER_CHAT = 100;

/** The demo's search. The index is the same as for real messages, but is made when it is needed and never saved. */
export class DemoSearch implements SearchCare {
    private cleared = false;
    private progress: Coverage["progress"];
    private readonly listeners = new Set<() => void>();

    constructor(
        private readonly all: ReadonlyMap<string, Message[]>,
        /** How many messages of a chat are unread. */
        private readonly unread: (chatId: string) => number,
    ) {}

    /** An index of everything the demo has made up so far. */
    private index(): SearchIndex {
        const index = new SearchIndex();
        if (this.cleared) return index;
        for (const m of [...this.all.values()].flat()) {
            const entry = entryOf(m, aboutMe(m));
            if (entry) index.put(entry);
        }
        return index;
    }

    /** Searches the messages of these chats, or of all of them. */
    find(query: string, chatIds?: string[], narrow: Narrow = {}): Found {
        const chats = chatIds && new Set(chatIds);
        const index = this.index();
        return {
            ...index.find(query, { narrow, ...(chats && { chats }) }),
            count: index.reach(chats).count,
            whole: !this.cleared && !!chats?.size,
            ...(this.cleared ? { cleared: true } : {}),
        };
    }

    /** Collects the messages that mention the person or answer theirs. */
    activity(request: ActivityRequest): Promise<Activity> {
        // Nothing is missing from the demo's chats, so the last ones are the unread ones.
        const last = (id: string) => {
            const theirs = this.all.get(id)?.filter((m) => !m.mine && !m.change) ?? [];
            return theirs
                .toReversed()
                .slice(0, this.unread(id))
                .map((m) => m.id);
        };
        const unread = Object.fromEntries(request.unread.map((id) => [id, last(id)]));
        const found = this.index().activity({ ...request, unread });
        return Promise.resolve({
            ...found,
            threads: found.threads.map((t) => ({ ...t, complete: true })),
            whole: !this.cleared,
            locked: 0,
            pending: 0,
            unsorted: 0,
            ...(this.cleared ? { cleared: true } : {}),
        });
    }

    /** Calls back when a message may have changed. Returns a way to stop that. */
    watch(listener: () => void): () => void {
        this.listeners.add(listener);
        return () => void this.listeners.delete(listener);
    }

    /** Tells everyone who listens that a message may have changed. */
    changed(): void {
        this.listeners.forEach((l) => l());
    }

    /** Counts the invented messages. */
    coverage(): Promise<Coverage> {
        const index = this.index();
        const texts = index.chatIds().flatMap((id) => index.in(id).map((e) => JSON.stringify(e)));
        return Promise.resolve({
            ...index.reach(),
            locked: 0,
            bytes: texts.reduce((n, t) => n + t.length, 0),
            cleared: this.cleared,
            ...(this.progress ? { progress: { ...this.progress } } : {}),
            unfinished: false,
        });
    }

    /** Only looks like reading. The messages are here anyway. */
    async rebuild(): Promise<void> {
        this.cleared = false;
        const progress = { done: 0, total: this.all.size };
        this.progress = progress;
        while (this.progress === progress && progress.done < progress.total) {
            await new Promise((r) => setTimeout(r, PER_CHAT));
            progress.done++;
            this.changed();
        }
        if (this.progress === progress) this.progress = undefined;
        this.changed();
    }

    /** Ends what looks like reading. */
    stop(): Promise<void> {
        this.progress = undefined;
        this.changed();
        return Promise.resolve();
    }

    /** Finds nothing from now on, until a rebuild. */
    clear(): Promise<void> {
        this.cleared = true;
        this.changed();
        return this.stop();
    }
}
