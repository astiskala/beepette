/** How long to collect changes before saving them, in milliseconds. */
const SAVE_AFTER = 5_000;
/** The least time from one save to the next, in milliseconds, because each writes the whole list. */
const SAVE_EVERY = 30_000;

/** Saves the chat list as it changes. One save follows another, so a slower, older one never finishes last. */
export class SnapshotWriter {
    private timer: ReturnType<typeof setTimeout> | undefined;
    private writing = Promise.resolve();
    private pending = false;
    private stopped = false;
    private savedAt = -Infinity;

    constructor(private readonly write: () => Promise<void>) {}

    /** Plans a save, unless one is planned already. */
    changed = (): void => {
        if (this.stopped) return;
        const wait = Math.max(SAVE_AFTER, this.savedAt + SAVE_EVERY - Date.now());
        this.timer ??= setTimeout(() => void this.flush(), wait);
    };

    /** Saves the newest state now. While a save is under way, one more follows it and no others. */
    flush(): Promise<void> {
        clearTimeout(this.timer);
        this.timer = undefined;
        if (!this.stopped && !this.pending) {
            this.pending = true;
            this.writing = this.writing.then(async () => {
                this.pending = false;
                if (this.stopped) return;
                try {
                    await this.write();
                    this.savedAt = Date.now();
                    this.postpone();
                } catch {
                    this.changed();
                }
            });
        }
        return this.writing;
    }

    /** Plans the next save again, counted from the one that just ended. */
    private postpone(): void {
        if (this.timer === undefined) return;
        clearTimeout(this.timer);
        this.timer = undefined;
        this.changed();
    }

    /** Stops saving for good, so that nothing is written after signing out. */
    stop(): void {
        this.stopped = true;
        clearTimeout(this.timer);
    }
}
