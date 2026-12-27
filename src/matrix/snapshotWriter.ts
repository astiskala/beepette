/** How long to collect changes before saving them, in milliseconds. */
const SAVE_EVERY = 5_000;

/** Saves the chat list as it changes. One save follows another, so a slower, older one never finishes last. */
export class SnapshotWriter {
    private timer: ReturnType<typeof setTimeout> | undefined;
    private writing = Promise.resolve();
    private pending = false;
    private stopped = false;

    constructor(private readonly write: () => Promise<void>) {}

    /** Plans a save, unless one is planned already. */
    changed = (): void => {
        if (!this.stopped) this.timer ??= setTimeout(() => void this.flush(), SAVE_EVERY);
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
                } catch {
                    this.changed();
                }
            });
        }
        return this.writing;
    }

    /** Stops saving for good, so that nothing is written after signing out. */
    stop(): void {
        this.stopped = true;
        clearTimeout(this.timer);
    }
}
