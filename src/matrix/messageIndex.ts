/**
 * @file The search index together with its encrypted copy in storage. It runs in a worker, which the page reaches
 * through remoteDesk.ts.
 */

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
}

/** What happened to messages since the index was last told. */
export interface Change {
    put: Entry[];
    edit: Edit[];
    remove: { chatId: string; id: string }[];
    forget: string[];
    depth: Record<string, Depth | null>;
}
/** An empty set of changes to add to. */
export const noChange = (): Change => ({ put: [], edit: [], remove: [], forget: [], depth: {} });

/** What a search found, and how many messages it looked through. */
export interface Results {
    hits: Entry[];
    more: boolean;
    count: number;
}

/** The search index as the rest of the app reaches it, usually in a worker. */
export interface SearchDesk {
    /** Loads what was saved. Changes and searches may come before it is done. */
    open(): Promise<Record<string, Depth>>;
    /** Takes in what happened to messages. Saved a little later. */
    change(change: Change): void;
    /** Searches the messages of these chats, or of all of them. */
    find(query: string, chatIds?: string[], narrow?: Narrow): Promise<Results>;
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
/** The name under which one part of the index is saved. */
const nameOf = (part: number) => `index ${part}`;

/** Keeps the index and its encrypted copy together. */
export class MessageIndex implements SearchDesk {
    private readonly index = new SearchIndex();
    private readonly depth = new Map<string, Depth>();
    private dropped: Set<string> | undefined = new Set();
    private changed = new Set<number>();
    private depthChanged = false;
    private editsChanged = false;
    private timer: ReturnType<typeof setTimeout> | undefined;
    private opening: Promise<void> | undefined;
    private saving: Promise<void> = Promise.resolve();
    /** The parts storage holds, even if they are empty. */
    private readonly present = new Set<number>();

    constructor(private readonly records: Records) {}

    async open(): Promise<Record<string, Depth>> {
        await (this.opening ??= this.load());
        return Object.fromEntries(this.depth);
    }

    /** Reads every saved part, and starts afresh with those that can't be read. */
    private async load(): Promise<void> {
        // A part that can't be read is as good as missing. Its messages come back as they are read again.
        const get = <T>(name: string) => this.records.get<T>(name).catch(() => null);
        const [depth, edits, ...parts] = await Promise.all([
            get<Record<string, Depth>>(DEPTH),
            get<Edit[]>(EDITS),
            ...Array.from({ length: PARTS }, (_, i) => get<Entry[]>(nameOf(i))),
        ]);
        // Without a reach these can be from before search knew of files, so they are completed as far as possible.
        const all = parts.flatMap((p) => p ?? []).map((e) => (depth ? e : completed(e)));
        if (!depth) for (const e of all) this.changed.add(partOf(e.chatId));
        this.depthChanged ||= !depth && all.length > 0;
        // Saved before the author was, so edits of it can't be checked. Its chat is read again.
        const old = new Set(all.flatMap((e) => (e.by === undefined ? e.chatId : [])));
        for (const id of old) this.changed.add(partOf(id));
        parts.forEach((p, i) => p && this.present.add(i));
        // Edits are saved without their words, so their chats are read again too.
        const wordless = new Set(edits?.map((x) => x.chatId));
        const lost = (id: string) => edits === null || old.has(id) || wordless.has(id) || !this.present.has(partOf(id));
        const stays = (e: { chatId: string }) => !this.dropped?.has(e.chatId);
        this.index.restore(
            all.filter((e) => stays(e) && !old.has(e.chatId)),
            (edits ?? []).filter(stays),
        );
        for (const [id, d] of Object.entries(depth ?? {}))
            if (lost(id)) this.depthChanged = true;
            else if (!this.depth.has(id) && !this.dropped?.has(id)) this.depth.set(id, d);
        this.dropped = undefined;
        this.expire();
    }

    /** Takes in changes, and saves the parts they touch a little later. */
    change({ put, edit, remove, forget, depth }: Change): void {
        for (const id of forget) {
            this.dropped?.add(id);
            this.index.forget(id);
            this.changed.add(partOf(id));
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
        for (const [id, d] of Object.entries(depth)) {
            if (d) this.depth.set(id, d);
            else {
                this.depth.delete(id);
                this.dropped?.add(id);
            }
            this.depthChanged = true;
        }
        if (this.changed.size || this.depthChanged)
            this.timer ??= setTimeout(() => void this.flush().catch(() => undefined), SAVE_EVERY);
    }

    /** Searches the messages of these chats, or of all of them. */
    async find(query: string, chatIds?: string[], narrow?: Narrow): Promise<Results> {
        await this.open();
        const chats = chatIds && new Set(chatIds);
        return {
            ...this.index.find(query, { ...(chats && { chats }), ...(narrow && { narrow }) }),
            count: this.index.reach(chats).count,
        };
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
        await this.open();
        this.expire();
        if (!this.changed.size && !this.depthChanged) return;
        const { changed, depthChanged, editsChanged } = this;
        this.editsChanged = false;
        this.changed = new Set();
        this.depthChanged = false;
        // How far a chat was read says nothing without the part its messages are in.
        for (const p of new Set([...this.depth.keys()].map(partOf))) if (!this.present.has(p)) changed.add(p);
        const entries = new Map([...changed].map((p) => [p, [] as Entry[]]));
        for (const id of this.index.chatIds()) entries.get(partOf(id))?.push(...this.index.in(id));
        const records: Record<string, unknown> = depthChanged
            ? { [DEPTH]: Object.fromEntries(this.depth), [OLD_DEPTH]: undefined }
            : {};
        if (editsChanged) records[EDITS] = this.index.waiting();
        for (const [p, list] of entries) records[nameOf(p)] = list;
        try {
            await this.records.put(records);
            for (const p of entries.keys()) this.present.add(p);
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
