/** @file Reads what search needs in the background: recent messages after a start, and everything again for a rebuild. */

import { safeGetRetryAfterMs, type HTTPError } from "matrix-js-sdk";
import type { Indexer } from "./indexer.ts";

/** How many of the chats that have to be read are done. */
export interface Progress {
    done: number;
    total: number;
}

/** How long to wait when the server asks for a pause: unless it says how long, and at most. In milliseconds. */
const PAUSE = { usual: 5000, most: 60_000 };

/** Resolves after a while, or as soon as the work is stopped. */
const pause = (ms: number, signal: AbortSignal) =>
    new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, ms);
        const stop = () => {
            clearTimeout(timer);
            resolve();
        };
        signal.addEventListener("abort", stop, { once: true });
    });

/** Reads for search, one chat after another. Only one such job runs at a time. */
export class Filling {
    private job: { stopper: AbortController; ended: Promise<void> } | undefined;
    /** Set while a job has chats to read. */
    progress: Progress | undefined;

    constructor(
        private readonly indexer: Indexer,
        /** Called when a job is over, also if it was interrupted. */
        private readonly ended: () => void = () => undefined,
    ) {}

    /** Whether chats still have to be read afresh, and nothing is doing so. */
    get unfinished(): boolean {
        return this.indexer.goals.size > 0 && !this.job;
    }

    /**
     * Finishes a rebuild that was interrupted, then unlocks what is loaded in each of these chats and reads one page in
     * those that have had none. Does nothing while another job runs.
     */
    async fill(chatIds: string[]): Promise<void> {
        // The rest follows after the next start, or when the person asks for it.
        if (!this.job) await this.start(chatIds).catch(() => undefined);
    }

    /** Reads every chat afresh, as far back as before, and then these as `fill` does. Rejects if it was interrupted. */
    async rebuild(chatIds: string[]): Promise<void> {
        await this.halt();
        if (!this.indexer.goals.size) await this.indexer.aim();
        await this.start(chatIds);
    }

    /** Stops for good. Chats whose turn hasn't come keep what was read of them. */
    async stop(): Promise<void> {
        await this.halt();
        for (const id of [...this.indexer.goals.keys()]) this.indexer.settle(id);
    }

    /** Stops what is running, and waits for it to end. */
    async halt(): Promise<void> {
        this.job?.stopper.abort();
        await this.job?.ended.catch(() => undefined);
    }

    /** Begins a job. It is over when the promise settles. */
    private start(chatIds: string[]): Promise<void> {
        const stopper = new AbortController();
        const ended = this.work(chatIds, stopper.signal)
            .catch((e: unknown) => {
                if (!stopper.signal.aborted) throw e;
            })
            .finally(() => {
                this.job = undefined;
                this.progress = undefined;
                this.ended();
            });
        this.job = { stopper, ended };
        return ended;
    }

    /** Goes through the chats until it is stopped. */
    private async work(chatIds: string[], signal: AbortSignal): Promise<void> {
        const { indexer } = this;
        // How far each chat reaches is known once its loaded messages were read.
        await indexer.caughtUp();
        // The chats used last come first, so that they are soon complete again.
        const planned = [...new Set([...chatIds, ...indexer.goals.keys()])].filter((id) => indexer.goals.has(id));
        const others = chatIds.filter((id) => !indexer.goals.has(id));
        const progress = { done: 0, total: planned.length + others.filter((id) => indexer.isNew(id)).length };
        if (progress.total) this.progress = progress;
        const ask = <T>(request: () => Promise<T>) => this.patiently(request, signal);
        for (const id of planned) {
            if (signal.aborted) return;
            await indexer.refresh(id, ask);
            progress.done++;
        }
        for (const id of others) {
            if (signal.aborted) return;
            await indexer.unlock(id);
            if (!indexer.isNew(id)) continue;
            await ask(() => indexer.readPage(id));
            progress.done++;
        }
    }

    /**
     * Makes a request. When the server wants fewer of them, it waits as long as asked and tries again. Undefined if the
     * server doesn't open the chat to the person any more.
     */
    private async patiently<T>(request: () => Promise<T>, signal: AbortSignal): Promise<T | undefined> {
        for (;;) {
            signal.throwIfAborted();
            try {
                return await request();
            } catch (e) {
                const { httpStatus } = e as Partial<HTTPError>;
                if (httpStatus === 403 || httpStatus === 404) return undefined;
                if (httpStatus !== 429) throw e;
                await pause(Math.min(safeGetRetryAfterMs(e, PAUSE.usual), PAUSE.most), signal);
            }
        }
    }
}
