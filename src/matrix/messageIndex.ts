/**
 * @file The search index together with its encrypted copy in storage. It runs in a worker, which the page reaches
 * through remoteDesk.ts.
 */

import type { ActivityQuery, Collected } from "../domain/activity.ts";
import { completed, type Entry, type Narrow } from "../domain/findable.ts";
import { SearchIndex, type Edit } from "../domain/search.ts";
import type { Records } from "../storage/vault.ts";
import { partOf, PARTS } from "./parts.ts";

/** Everything sent in a chat since `at` has been read. `from` is where to read on, and null at the chat's start. */
export interface Depth {
    from: string | null;
    at: number;
    /** How many pages were read for search alone. */
    pages: number;
    /** Messages and edits that were read but couldn't be unlocked. */
    locked?: string[];
    /**
     * It is known of each message whom it names and what it answers. Missing for a chat that was read before the index
     * kept that.
     */
    related?: true;
    /**
     * It is known of each message which thread it is in. Missing for a chat that was read before the index kept that.
     * Reading it again takes requests, so that waits for a rebuild.
     */
    threaded?: true;
    /** While the chat still has to be read afresh. */
    goal?: Goal;
}

/** The plan to read a chat afresh. */
export interface Goal {
    /** How far back to read, which is 0 for the start of the chat. */
    at: number;
    /** What was kept of the chat before is gone, and reading goes on from where it is now. */
    begun: boolean;
}

/** What happened to messages since the index was last told. */
export interface Change {
    put: Entry[];
    edit: Edit[];
    remove: { chatId: string; id: string }[];
    forget: string[];
    depth: Record<string, Depth | null>;
    /** The person wants the index again after they cleared it. */
    wake?: true;
}
/** An empty set of changes to add to. */
export const noChange = (): Change => ({ put: [], edit: [], remove: [], forget: [], depth: {} });

/** What a search found, and how many messages it looked through. */
export interface Results {
    hits: Entry[];
    more: boolean;
    count: number;
}

/** What the index holds, and the space it takes in storage. */
export interface Contents {
    count: number;
    /** When the oldest message was sent. */
    since?: number;
    bytes: number;
    /** The person cleared it, and nothing goes in until they want it again. */
    cleared: boolean;
}

/** The search index as the rest of the app reaches it, usually in a worker. */
export interface SearchDesk {
    /** Loads what was saved. Changes and searches may come before it is done. */
    open(): Promise<Record<string, Depth>>;
    /** Takes in what happened to messages. Saved a little later. */
    change(change: Change): void;
    /** Searches the messages of these chats, or of all of them. */
    find(query: string, chatIds?: string[], narrow?: Narrow): Promise<Results>;
    /** Collects the messages that mention the person or answer theirs. */
    activity(query: ActivityQuery): Promise<Collected>;
    /** Tells what the index holds. */
    about(): Promise<Contents>;
    /** Tells when the oldest message of each chat was sent. */
    oldest(): Promise<Record<string, number>>;
    /** Deletes everything it holds, here and in storage. Then nothing goes in before a change that wakes it. */
    clear(): Promise<void>;
    /** Saves now, after any save that is under way. */
    flush(): Promise<void>;
    /** Saves and lets go of the storage. */
    close(): Promise<void>;
}

/** How long to collect changes before saving them, in milliseconds. */
const SAVE_EVERY = 10_000;
const DEPTH = "index reach";
/** Its name before files without words were kept. What it says was read has to be read again to find them. */
const OLD_DEPTH = "index depth";
const EDITS = "index edits";
/** Its record is only there while the index is cleared. */
const CLEARED = "index cleared";
/** The name under which one part of the index is saved. */
const nameOf = (part: number) => `index ${part}`;
/** The names of all records that belong to the index. */
const NAMES = [DEPTH, OLD_DEPTH, EDITS, CLEARED, ...Array.from({ length: PARTS }, (_, i) => nameOf(i))];

/** Every message in the parts that could be read, one at a time. */
function* messagesIn(parts: (Entry[] | null | undefined)[]): Iterable<Entry> {
    for (const part of parts) if (part) yield* part;
}

/** Keeps the index and its encrypted copy together. */
export class MessageIndex implements SearchDesk {
    private index = new SearchIndex();
    private readonly depth = new Map<string, Depth>();
    /** Chats left while the saved index was still loading. */
    private dropped: Set<string> | undefined = new Set();
    /** Chats that started afresh meanwhile. Their messages stay, but not how far back they were read. */
    private restarted: Set<string> | undefined = new Set();
    private changed = new Set<number>();
    private depthChanged = false;
    private editsChanged = false;
    private timer: ReturnType<typeof setTimeout> | undefined;
    private opening: Promise<void> | undefined;
    private saving: Promise<void> = Promise.resolve();
    /** The parts storage holds, even if they are empty. */
    private readonly present = new Set<number>();
    private cleared = false;
    /** Woken before the saved index was here. */
    private woken = false;
    /** What the saved index takes. Unknown after each save, until someone asks. */
    private bytes: number | undefined;

    constructor(private readonly records: Records) {}

    async open(): Promise<Record<string, Depth>> {
        await this.ready();
        return Object.fromEntries(this.depth);
    }

    /** Waits for the saved index without copying every chat's depth on each search or save. */
    private ready(): Promise<void> {
        return (this.opening ??= this.load());
    }

    /** Reads every saved part, and starts afresh with those that can't be read. */
    private async load(): Promise<void> {
        // A part that can't be read is as good as missing. Its messages come back as they are read again.
        const get = <T>(name: string) => this.records.get<T>(name).catch(() => null);
        const [cleared, depth, edits, ...parts] = await Promise.all([
            get<boolean>(CLEARED),
            get<Record<string, Depth>>(DEPTH),
            get<Edit[]>(EDITS),
            ...Array.from({ length: PARTS }, (_, i) => get<Entry[]>(nameOf(i))),
        ]);
        if (cleared && !this.woken) {
            this.empty();
            return;
        }
        // Before the author was saved, edits couldn't be checked. The entire chat must be read again.
        const old = new Set<string>();
        for (const [i, part] of parts.entries()) {
            if (!part) continue;
            this.present.add(i);
            for (const e of part) if (e.by === undefined) old.add(e.chatId);
        }
        for (const id of old) this.changed.add(partOf(id));
        // Edits are saved without their words, so their chats are read again too.
        const wordless = new Set(edits?.map((x) => x.chatId));
        const lost = (id: string) => edits === null || old.has(id) || wordless.has(id) || !this.present.has(partOf(id));
        const stays = (e: { chatId: string }) => !this.dropped?.has(e.chatId);
        this.index.restore(this.entries(parts, old, !!depth), (edits ?? []).filter(stays));
        this.restoreDepth(depth ?? {}, lost);
        this.dropped = undefined;
        this.restarted = undefined;
        this.expire();
        this.saveSoon();
    }

    /** Reads one part at a time without flattening or copying the whole index. Older records lack file fields. */
    private *entries(parts: (Entry[] | null | undefined)[], old: Set<string>, current: boolean): Iterable<Entry> {
        for (const e of messagesIn(parts)) {
            const dropped = this.dropped?.has(e.chatId);
            if (!current || dropped) this.changed.add(partOf(e.chatId));
            if (!current) this.depthChanged = true;
            if (!dropped && !old.has(e.chatId)) yield current ? e : completed(e);
        }
    }

    /** Takes over how far each chat reached when it was saved, unless messages of it were lost or it started afresh. */
    private restoreDepth(saved: Record<string, Depth>, lost: (id: string) => boolean): void {
        for (const [id, d] of Object.entries(saved)) {
            if (lost(id) || this.dropped?.has(id) || this.restarted?.has(id)) this.depthChanged = true;
            else if (!this.depth.has(id)) this.depth.set(id, d);
        }
    }

    /** Takes in changes, and saves the parts they touch a little later. */
    change({ put, edit, remove, forget, depth, wake }: Change): void {
        if (wake) {
            this.woken = true;
            this.cleared = false;
            this.depthChanged = true;
        }
        if (this.cleared) return;
        for (const id of forget) {
            this.dropped?.add(id);
            if (this.index.forget(id)) this.changed.add(partOf(id));
        }
        // Removed first, so that a message whose edit was taken back can return with its own words.
        for (const { chatId, id } of remove) {
            const known = this.index.remove(chatId, id);
            // Before the saved messages are here, it may still be among them.
            if (known || this.dropped) this.changed.add(partOf(chatId));
        }
        for (const e of put) if (this.index.put(e)) this.changed.add(partOf(e.chatId));
        for (const e of edit) if (this.index.edit(e)) this.changed.add(partOf(e.chatId));
        this.editsChanged ||= edit.length + put.length + remove.length + forget.length > 0;
        this.changeDepth(depth);
        this.saveSoon();
    }

    /** Takes in how far each chat reaches now. Without a depth, it starts afresh. */
    private changeDepth(depth: Change["depth"]): void {
        for (const [id, d] of Object.entries(depth)) {
            if (d) this.depth.set(id, d);
            // Before the saved ones are here, it may still be among them.
            else if (!this.depth.delete(id) && !this.restarted?.add(id)) continue;
            this.depthChanged = true;
        }
    }

    /** Plans a save, if there is anything to save. */
    private saveSoon(): void {
        if (this.changed.size || this.depthChanged) {
            this.timer ??= setTimeout(() => void this.flush().catch(() => undefined), SAVE_EVERY);
        }
    }

    /** Searches the messages of these chats, or of all of them. */
    async find(query: string, chatIds?: string[], narrow?: Narrow): Promise<Results> {
        await this.ready();
        const chats = chatIds && new Set(chatIds);
        return {
            ...this.index.find(query, { ...(chats && { chats }), ...(narrow && { narrow }) }),
            count: this.index.reach(chats).count,
        };
    }

    async activity(query: ActivityQuery): Promise<Collected> {
        await this.ready();
        return this.index.activity(query);
    }

    async about(): Promise<Contents> {
        await this.ready();
        this.expire();
        this.bytes ??= await this.records.size(NAMES);
        return { ...this.index.reach(), bytes: this.bytes, cleared: this.cleared };
    }

    async oldest(): Promise<Record<string, number>> {
        await this.ready();
        return this.index.oldest();
    }

    clear(): Promise<void> {
        const wipe = async () => {
            await this.ready();
            // All at once, so that nothing is left half deleted. Only then is it gone here too.
            await this.records.put({ ...Object.fromEntries(NAMES.map((n) => [n, undefined])), [CLEARED]: true });
            this.empty();
        };
        return (this.saving = this.saving.catch(() => undefined).then(wipe));
    }

    /** Lets go of everything, with nothing left to save. */
    private empty(): void {
        clearTimeout(this.timer);
        this.timer = undefined;
        this.index = new SearchIndex();
        this.index.restore([]);
        this.dropped = undefined;
        this.restarted = undefined;
        this.depth.clear();
        this.present.clear();
        this.changed.clear();
        this.depthChanged = false;
        this.editsChanged = false;
        this.bytes = undefined;
        this.woken = false;
        this.cleared = true;
    }

    /** Drops messages whose time is up. */
    private expire(): void {
        for (const id of this.index.expire(Date.now())) this.changed.add(partOf(id));
    }

    /** Saves now, after any save that is under way. */
    flush(): Promise<void> {
        return (this.saving = this.saving.catch(() => undefined).then(() => this.save()));
    }

    /** Writes the parts that changed since the last save. */
    private async save(): Promise<void> {
        clearTimeout(this.timer);
        this.timer = undefined;
        await this.ready();
        this.expire();
        if (!this.changed.size && !this.depthChanged) return;
        const { changed, depthChanged, editsChanged } = this;
        this.editsChanged = false;
        this.changed = new Set();
        this.depthChanged = false;
        // How far a chat was read says nothing without the part its messages are in.
        for (const p of new Set([...this.depth.keys()].map(partOf))) if (!this.present.has(p)) changed.add(p);
        const entries = new Map([...changed].map((p) => [p, [] as Entry[]]));
        for (const id of this.index.chatIds()) {
            const list = entries.get(partOf(id));
            if (list) this.index.in(id, list);
        }
        const records: Record<string, unknown> = depthChanged
            ? { [DEPTH]: Object.fromEntries(this.depth), [OLD_DEPTH]: undefined, [CLEARED]: undefined }
            : {};
        if (editsChanged) records[EDITS] = this.index.waiting();
        for (const [p, list] of entries) records[nameOf(p)] = list;
        try {
            await this.records.put(records);
            for (const p of entries.keys()) this.present.add(p);
            this.bytes = undefined;
        } catch (e) {
            changed.forEach((p) => this.changed.add(p));
            this.depthChanged ||= depthChanged;
            this.editsChanged ||= editsChanged;
            throw e;
        }
    }

    async close(): Promise<void> {
        await this.flush().catch(() => undefined);
        clearTimeout(this.timer);
        this.records.close();
    }
}
