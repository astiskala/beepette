import type { Drafts } from "../source/source.ts";
import type { Vault } from "../storage/vault.ts";

const SAVE_AFTER = 400;
const RETRY_AFTER = 2_000;

/** Whether a draft holds anything worth keeping. */
const written = (d: Drafts[string] | undefined): boolean => !!d?.text || !!d?.reply;
/** The saved drafts that have been sent or cleared since. */
const removed = (saved: Drafts, now: Drafts): Drafts =>
    Object.fromEntries(Object.entries(saved).filter(([id, d]) => written(d) && !written(now[id])));

/** Whether a chat came back to the inbox since these were saved. */
const cameBack = (saved: Drafts, now: Drafts): boolean =>
    Object.entries(now).some(([id, d]) => !!d.returned && d.returned !== saved[id]?.returned);

/** Serializes encrypted draft snapshots. Only the session knows how to wait for the outbox. */
export class DraftStore {
    private onDisk: Drafts = {};
    private pending: Drafts | undefined;
    private timer: ReturnType<typeof setTimeout> | undefined;
    private reading: Promise<Drafts> | undefined;
    private writing = Promise.resolve();
    private revision = 0;
    private savedRevision = 0;
    private stopped = false;
    private unreadable = false;
    private failed = false;

    constructor(
        private vault: Pick<Vault, "get" | "put">,
        private settled: () => Promise<boolean>,
    ) {}

    /** Whether drafts couldn't be read or saved last time. */
    get trouble(): boolean {
        return this.unreadable || this.failed;
    }

    /** Whether closing the page now could lose a draft. */
    get unsaved(): boolean {
        return !!this.reading || this.trouble || this.savedRevision !== this.revision;
    }

    /** Reads the saved drafts. Asking again meanwhile gives the same answer. */
    load(): Promise<Drafts> {
        return (this.reading ??= this.read().finally(() => {
            this.reading = undefined;
        }));
    }

    /** Reads them from storage, and blocks saving while they can't be read. */
    private async read(): Promise<Drafts> {
        try {
            this.onDisk = (await this.vault.get<Drafts>("drafts")) ?? {};
            this.unreadable = false;
            return this.onDisk;
        } catch (error) {
            // An unreadable record may hold drafts for chats that have not opened yet.
            this.unreadable = true;
            throw error;
        }
    }

    /** Whether saving is safe. Writing over drafts that couldn't be read would lose them. */
    private canWrite(): boolean {
        return !this.stopped && !this.unreadable;
    }

    /** Takes the newest drafts, and saves them a moment later. */
    change(drafts: Drafts): void {
        if (!this.canWrite()) return;
        this.revision++;
        this.pending = drafts;
        // A sent draft must not reappear after a crash, and no rule may archive a chat that was just moved back.
        if (Object.keys(removed(this.onDisk, drafts)).length || cameBack(this.onDisk, drafts)) void this.flush();
        else this.schedule(SAVE_AFTER);
    }

    /** Plans the next save, unless one is planned already. */
    private schedule(delay: number): void {
        this.timer ??= setTimeout(() => void this.flush(), delay);
    }

    /** Saves whatever still waits, after any save that is under way. */
    flush(): Promise<void> {
        clearTimeout(this.timer);
        this.timer = undefined;
        const { pending, revision } = this;
        if (pending) {
            this.pending = undefined;
            this.writing = this.writing.then(() => this.write(pending, revision));
        }
        return this.writing;
    }

    /** Saves the drafts, and keeps a sent one until its message is safe in the queue. */
    private async write(drafts: Drafts, revision: number): Promise<void> {
        if (!this.canWrite()) return;
        try {
            const safe = await this.settled();
            if (!this.canWrite()) return;
            // Until the outbox is durable, the old draft might be the only copy.
            const waiting = safe ? {} : removed(this.onDisk, drafts);
            const next = { ...drafts, ...waiting };
            await this.vault.put({ drafts: next });
            this.onDisk = next;
            this.failed = false;
            if (!Object.keys(waiting).length) {
                this.savedRevision = revision;
                return;
            }
        } catch {
            this.failed = true;
        }
        // A newer snapshot can already be queued even when pending is empty.
        if (this.stopped || revision !== this.revision) return;
        this.pending = drafts;
        this.schedule(RETRY_AFTER);
    }

    /** Stops saving for good, so that nothing is written after signing out. */
    stop(): void {
        this.stopped = true;
        clearTimeout(this.timer);
        this.pending = undefined;
    }
}
