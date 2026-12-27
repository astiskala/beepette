import { markKey, type Bookmark } from "../domain/bookmarks.ts";
import { entryOf, type Narrow } from "../domain/findable.ts";
import { SearchIndex } from "../domain/search.ts";
import type { Message } from "../domain/types.ts";
import type { Coverage, Found, SearchCare } from "../source/source.ts";

/** How long the demo pretends to read a chat, in milliseconds. */
const PER_CHAT = 100;

/** The demo's search. The index is the same as for real messages, but is made when it is needed and never saved. */
export class DemoSearch implements SearchCare {
    private cleared = false;
    private progress: Coverage["progress"];

    constructor(
        private readonly all: ReadonlyMap<string, Message[]>,
        private readonly bookmarks: { list: Bookmark[] },
    ) {}

    /** An index of everything the demo has made up so far. */
    private index(): SearchIndex {
        const index = new SearchIndex();
        if (this.cleared) return index;
        for (const m of [...this.all.values()].flat()) {
            const entry = entryOf(m);
            if (entry) index.put(entry);
        }
        return index;
    }

    /** Searches the messages of these chats, or of all of them. */
    find(query: string, chatIds?: string[], narrow: Narrow = {}): Found {
        const chats = chatIds && new Set(chatIds);
        const index = this.index();
        if (narrow.bookmarked) {
            const marks = this.bookmarks.list.filter((b) => !chats || chats.has(b.chatId));
            const only = marks.map(markKey);
            const lacking = new Set(index.lacking(only));
            return {
                ...index.find(query, { narrow: { ...narrow, only } }),
                count: marks.length,
                whole: true,
                marked: { count: marks.length, missing: marks.filter((b) => lacking.has(markKey(b))) },
            };
        }
        return {
            ...index.find(query, { narrow, ...(chats && { chats }) }),
            count: index.reach(chats).count,
            whole: !this.cleared && !!chats?.size,
            ...(this.cleared ? { cleared: true } : {}),
        };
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
        }
        if (this.progress === progress) this.progress = undefined;
    }

    /** Ends what looks like reading. */
    stop(): Promise<void> {
        this.progress = undefined;
        return Promise.resolve();
    }

    /** Finds nothing from now on, until a rebuild. */
    clear(): Promise<void> {
        this.cleared = true;
        return this.stop();
    }
}
