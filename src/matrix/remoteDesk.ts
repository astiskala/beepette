import type { SearchDesk } from "./messageIndex.ts";

type Call = { [K in keyof SearchDesk]: { n: number; call: K; args: Parameters<SearchDesk[K]> } }[keyof SearchDesk];
interface Answer {
    n: number;
    value?: unknown;
    failed?: true;
}

/** Carries out one call that the page sent to the worker. */
function run(desk: SearchDesk, c: Call): unknown {
    switch (c.call) {
        case "open":
            return desk.open();
        case "change":
            desk.change(...c.args);
            return undefined;
        case "find":
            return desk.find(...c.args);
        case "flush":
            return desk.flush();
        case "close":
            return desk.close();
    }
}

/** The worker's end of the line. */
export function serveDesk(port: MessagePort, connect: () => Promise<SearchDesk>): void {
    const desk = connect();
    // Every call reports a failed start itself.
    desk.catch(() => undefined);
    port.onmessage = ({ data }: MessageEvent<Call>) => {
        void desk
            .then((d) => run(d, data))
            .then(
                (value): Answer => ({ n: data.n, value }),
                (): Answer => ({ n: data.n, failed: true }),
            )
            .then((answer) => port.postMessage(answer));
    };
}

const UNAVAILABLE = "Search isn't available right now.";
/** Locking and signing out wait for the worker, but never longer than this. */
const PATIENCE = 5000;

interface Line {
    patience?: number;
    /** Aborted when the worker couldn't start, since it will never answer then. */
    broken?: AbortSignal;
}

/** The page's end. Calls are carried out in the order they are made. */
export function callDesk(port: MessagePort, { patience = PATIENCE, broken }: Line = {}): SearchDesk {
    const waiting = new Map<number, (a: Answer) => void>();
    broken?.addEventListener("abort", () => {
        for (const [id, answer] of waiting) answer({ n: id, failed: true });
        waiting.clear();
    });
    let n = 0;
    port.onmessage = ({ data }: MessageEvent<Answer>) => {
        waiting.get(data.n)?.(data);
        waiting.delete(data.n);
    };
    const ask = <T>(call: Call["call"], ...args: unknown[]) =>
        new Promise<T>((resolve, reject) => {
            if (broken?.aborted) {
                reject(new Error(UNAVAILABLE));
                return;
            }
            const id = n++;
            waiting.set(id, (a) => (a.failed ? reject(new Error(UNAVAILABLE)) : resolve(a.value as T)));
            port.postMessage({ n: id, call, args });
        });
    const askBriefly = (call: "flush" | "close") => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const tooLate = new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => reject(new Error(UNAVAILABLE)), patience);
        });
        return Promise.race([ask<undefined>(call), tooLate]).finally(() => clearTimeout(timer));
    };
    return {
        open: () => ask("open"),
        change: (change) => void ask("change", change).catch(() => undefined),
        find: (query, chatIds) => ask("find", query, chatIds),
        flush: () => askBriefly("flush"),
        close: () => askBriefly("close").finally(() => port.close()),
    };
}
