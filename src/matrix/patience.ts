import { Unseen } from "../source/source.ts";

/** How long to wait for a saved change to come back in a sync, in milliseconds. */
const PATIENCE = 15_000;

/** Resolves once `seen` holds. Rejects if it throws, or with `Unseen` when it takes too long. */
export function untilSeen(
    subscribe: (listener: () => void) => () => void,
    seen: () => boolean,
    patience = PATIENCE,
): Promise<void> {
    return new Promise((resolve, reject) => {
        const end = (settle: () => void) => {
            clearTimeout(timer);
            stop();
            settle();
        };
        const look = () => {
            try {
                if (seen()) end(resolve);
            } catch (e) {
                end(() => reject(e instanceof Error ? e : new Error("Something went wrong.")));
            }
        };
        const stop = subscribe(look);
        const timer = setTimeout(() => end(() => reject(new Unseen())), patience);
        look();
    });
}
