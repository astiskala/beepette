import { MemoryStore, SyncAccumulator, type IMinimalEvent, type IRooms, type ISyncResponse } from "matrix-js-sdk";
import type { ISavedSync } from "matrix-js-sdk/lib/store/index.js";
import type { Vault } from "../storage/vault.ts";
import { partOf, PARTS } from "./parts.ts";

/** How long to collect small changes before saving them, in milliseconds. */
const SAVE_EVERY = 60_000;
/** The wait after a save that failed, in milliseconds. */
const TRY_AGAIN = 15_000;

/** What is saved beside the joined chats: the sync position, the account's settings, and rooms the person isn't in. */
interface Meta {
    nextBatch: string;
    accountData: IMinimalEvent[];
    rest: Omit<IRooms, "join">;
}

/**
 * The library's saved sync, encrypted. Chats are spread over a fixed number of records, and only
 * records with changes are rewritten, together with the sync position they belong to.
 */
export class EncryptedSyncStore extends MemoryStore {
    private readonly sync = new SyncAccumulator();
    private changed = new Set<number>();
    private pending = false;
    private savedAt = Date.now();
    /** Whether this browser holds a copy yet. Without one, a reload starts over. */
    private kept = false;
    private failedAt = 0;
    private saving: Promise<void> | undefined;
    /** Told whether the latest save worked, each time that changes. */
    onSaved: (ok: boolean) => void = () => undefined;

    constructor(private readonly vault: Vault) {
        super();
    }

    /** What the library starts from: the last sync that was saved, or nothing. */
    override getSavedSync(): Promise<ISavedSync | null> {
        const { nextBatch, accountData, roomsData } = this.sync.getJSON();
        return Promise.resolve(nextBatch ? { nextBatch, accountData, roomsData } : null);
    }

    /** Where the next sync goes on from, or nothing the first time. */
    override getSavedSyncToken(): Promise<string | null> {
        return Promise.resolve(this.sync.getNextBatchToken() || null);
    }

    /** Loads the saved copy. Call once, before the client starts. */
    async load(): Promise<void> {
        const meta = await this.vault.get<Meta>("sync");
        if (!meta) return;
        this.kept = true;
        const parts = await Promise.all(
            Array.from({ length: PARTS }, (_, i) => this.vault.get<IRooms["join"]>(`sync ${i}`)),
        );
        const join = Object.assign({}, ...parts) as IRooms["join"];
        this.sync.accumulate(
            { next_batch: meta.nextBatch, rooms: { ...meta.rest, join }, account_data: { events: meta.accountData } },
            true,
        );
    }

    /** Takes in a sync, and remembers which parts of the saved copy it touches. */
    override setSyncData(data: ISyncResponse): Promise<void> {
        const rooms = data.rooms as Partial<IRooms> | undefined;
        for (const id of [...Object.keys(rooms?.join ?? {}), ...Object.keys(rooms?.leave ?? {})]) {
            this.changed.add(partOf(id));
        }
        this.sync.accumulate(data);
        this.pending = true;
        return Promise.resolve();
    }

    /** Whether to save now. The library asks after every sync, and the first full one is saved at once. */
    override wantsSave(): boolean {
        if (this.failedAt) return Date.now() - this.failedAt > TRY_AGAIN;
        return this.pending && (!this.kept || this.changed.size > PARTS / 2 || Date.now() - this.savedAt > SAVE_EVERY);
    }

    /**
     * Saves what changed. An error here would end the library's sync without a word, so it is reported and tried again
     * instead.
     */
    override save(): Promise<void> {
        return this.writeOnce().catch(() => undefined);
    }

    /** Saves, or waits for the save that is under way. */
    private writeOnce(): Promise<void> {
        return (this.saving ??= this.write().finally(() => (this.saving = undefined)));
    }

    /** Writes the parts that changed. A failed save keeps them for the next try. */
    private async write(): Promise<void> {
        if (!this.pending) return;
        const changed = this.changed;
        this.changed = new Set();
        this.pending = false;
        this.savedAt = Date.now();
        const { nextBatch, accountData, roomsData } = this.sync.getJSON(true);
        const { join, ...rest } = roomsData;
        const records: Record<string, unknown> = { sync: { nextBatch, accountData, rest } satisfies Meta };
        for (const p of changed) records[`sync ${p}`] = {};
        for (const [id, room] of Object.entries(join)) {
            const p = partOf(id);
            if (changed.has(p)) (records[`sync ${p}`] as IRooms["join"])[id] = room;
        }
        try {
            await this.vault.put(records);
        } catch (e) {
            // Keep the changes marked, or a later save would pair a new position with old chats.
            changed.forEach((p) => this.changed.add(p));
            this.pending = true;
            if (!this.failedAt) this.onSaved(false);
            this.failedAt = Date.now();
            throw e;
        }
        this.kept = true;
        if (this.failedAt) this.onSaved(true);
        this.failedAt = 0;
    }

    /**
     * Saves now, after any save that is under way. The server's position is only ever saved with its chats, so a lost
     * save just means a longer catch-up.
     */
    async flush(): Promise<void> {
        await this.saving?.catch(() => undefined);
        await this.writeOnce();
    }
}
