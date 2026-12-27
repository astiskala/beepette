import type { MatrixClient } from "matrix-js-sdk";
import { markKey, type Bookmark } from "../domain/bookmarks.ts";
import type { Narrow } from "../domain/findable.ts";
import type { Chat } from "../domain/types.ts";
import type { Coverage, Found, SearchCare } from "../source/source.ts";
import { Filling } from "./filling.ts";
import { Indexer } from "./indexer.ts";
import type { SearchDesk } from "./messageIndex.ts";

/** The chats search reads a page of by itself, and again when the person asks for more in all chats. */
const RECENT = { days: 90, chats: 100 };
/** Pages to read when the person asks for more in a few chats. In more chats than that it is one page each. */
const FURTHER = { pages: 4, chats: 10 };

/** What search needs from the source. */
interface Host {
    /** The chats that are shown. */
    chats(): Chat[];
    /** Whether this browser has the keys. Without them, most messages couldn't be read yet. */
    hasKeys(): boolean;
    /** The person's bookmarks. Rejects if they can't be read. */
    bookmarks(): Promise<Bookmark[]>;
}

/** Search as the source offers it. It works once a client is attached. */
export class Searching implements SearchCare {
    private indexer: Indexer | undefined;
    private filling: Filling | undefined;

    constructor(
        private readonly desk: SearchDesk | undefined,
        private readonly host: Host,
    ) {}

    /** Starts to fill the index, once the client has its chats. */
    attach(client: MatrixClient): void {
        if (!this.desk) return;
        this.indexer = new Indexer(this.desk, client);
        this.filling = new Filling(this.indexer);
        void this.indexer.start().then(
            () => this.fill(),
            () => undefined,
        );
    }

    /** Starts with the recent messages of the chats in use. */
    fill(): void {
        if (this.host.hasKeys()) void this.filling?.fill(this.recent());
    }

    /** The chats with recent messages, which are read further back without being asked. */
    private recent(): string[] {
        return this.host
            .chats()
            .filter((c) => !c.aside && c.lastActivity > Date.now() - RECENT.days * 86_400_000)
            .sort((a, b) => b.lastActivity - a.lastActivity)
            .slice(0, RECENT.chats)
            .map((c) => c.id);
    }

    /** Those of these chats that were used last, as many as search reads at a time. */
    private latest(chatIds: string[]): string[] {
        if (chatIds.length <= RECENT.chats) return chatIds;
        const when = new Map(this.host.chats().map((c) => [c.id, c.lastActivity]));
        return chatIds.toSorted((a, b) => (when.get(b) ?? 0) - (when.get(a) ?? 0)).slice(0, RECENT.chats);
    }

    /** Notes that a chat has something new to index. */
    read(chatId: string): void {
        this.indexer?.read(chatId);
    }

    /** Drops a chat from the index. */
    forget(chatId: string): void {
        this.indexer?.forget(chatId);
    }

    /** Starts a chat's index afresh, after the server skipped messages. */
    reset(chatId: string): void {
        this.indexer?.reset(chatId);
    }

    /** The indexer, or an error for the person if it isn't there yet. */
    private ready(): Indexer {
        if (!this.indexer) throw new Error("Search isn't available yet. Try again in a moment.");
        return this.indexer;
    }

    /** Searches messages, and leaves out chats that aren't in the list. */
    async find(query: string, chatIds?: string[], narrow?: Narrow): Promise<Found> {
        if (narrow?.bookmarked) return this.findMarked(query, chatIds, narrow);
        const found = await this.ready().find(query, chatIds, narrow);
        const here = new Set(this.host.chats().map((c) => c.id));
        const { cleared } = this.ready();
        return { ...found, hits: found.hits.filter((h) => here.has(h.chatId)), ...(cleared ? { cleared } : {}) };
    }

    /** Searches the messages with a bookmark. The index may have nothing of some, so it says which. */
    private async findMarked(query: string, chatIds: string[] | undefined, narrow: Narrow): Promise<Found> {
        const chats = new Set(chatIds ?? this.host.chats().map((c) => c.id));
        const marks = (await this.host.bookmarks()).filter((b) => chats.has(b.chatId));
        const only = marks.map(markKey);
        const { missing = [], ...found } = await this.ready().find(query, [...chats], { ...narrow, only });
        const lacking = new Set(missing);
        // Everything that has a bookmark was searched, however far back the rest goes.
        return {
            ...found,
            whole: true,
            marked: { count: marks.length, missing: marks.filter((b) => lacking.has(markKey(b))) },
        };
    }

    /** Reads older messages into the index, in the latest of these chats if there are many. Returns whether there are more. */
    async further(chatIds?: string[]): Promise<boolean> {
        if (this.ready().cleared) return false;
        const ids = chatIds ? this.latest(chatIds) : this.recent();
        return this.ready().further(ids, chatIds && ids.length <= FURTHER.chats ? FURTHER.pages : 1);
    }

    /** Tells what the index holds, and how reading for it is going. */
    async coverage(): Promise<Coverage> {
        const indexer = this.ready();
        const { count, since, bytes } = (await this.desk?.about()) ?? { count: 0 };
        const progress = this.filling?.progress;
        return {
            count,
            ...(since === undefined ? {} : { since }),
            ...(bytes === undefined ? {} : { bytes }),
            locked: indexer.lockedCount(),
            cleared: indexer.cleared,
            ...(progress ? { progress: { ...progress } } : {}),
            unfinished: this.filling?.unfinished ?? false,
        };
    }

    /** Reads every chat afresh, as far back as before. After a clear it starts with recent messages. */
    async rebuild(): Promise<void> {
        const indexer = this.ready();
        if (!this.host.hasKeys())
            throw new Error("Verify this browser first. Without its keys, messages can't be read.");
        if (indexer.cleared) indexer.wake(this.host.chats().map((c) => c.id));
        await this.filling?.rebuild(this.recent()).catch(() => {
            throw new Error("Couldn't get all messages. Check your connection.");
        });
        await this.save();
    }

    /** Stops reading in the background, and gives up a rebuild. */
    async stop(): Promise<void> {
        await this.filling?.stop();
        await this.save();
    }

    /** Empties the index, after stopping whatever fills it. */
    async clear(): Promise<void> {
        const indexer = this.ready();
        await this.filling?.halt();
        await indexer.clear().catch(() => {
            throw new Error("Couldn't clear the index. Try again.");
        });
    }

    /** Saves now rather than a little later. If that fails, the next save tries again. */
    private async save(): Promise<void> {
        await this.desk?.flush().catch(() => undefined);
    }
}
