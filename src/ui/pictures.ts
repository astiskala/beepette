import { useCallback, useSyncExternalStore } from "react";
import type { Source } from "../source/source.ts";
import { useSource } from "./data.ts";
import { turns } from "./turns.ts";

/** Milliseconds a row has to stay before its picture loads. Skip rows that fly past while scrolling. */
const SETTLED = 120;
/** Milliseconds to wait before trying a failed picture again. */
const RETRY = 5 * 60_000;
/** How many pictures to keep after their last row disappears. The encrypted copy survives eviction. */
const KEEP = 128;

const inTurn = turns(6);

/** One load and one address for all the places showing the same picture. */
interface Picture {
    listeners: Set<() => void>;
    url?: string;
    retry?: number;
    loading?: boolean;
    timer?: ReturnType<typeof setTimeout> | undefined;
}

const pictures = new Map<string, Picture>();
/** Pictures off screen, oldest first. This bounds the failure records too. */
const idle = new Set<string>();

/** Releases an unseen picture once enough newer ones have taken its place. */
function rest(address: string, picture: Picture): void {
    if (picture.listeners.size || picture.loading) return;
    clearTimeout(picture.timer);
    picture.timer = undefined;
    if (!picture.url && !picture.retry) {
        pictures.delete(address);
        return;
    }
    idle.add(address);
    if (idle.size <= KEEP) return;
    const oldest = idle.values().next().value;
    if (!oldest) return;
    const url = pictures.get(oldest)?.url;
    if (url) URL.revokeObjectURL(url);
    pictures.delete(oldest);
    idle.delete(oldest);
}

/** Shares a single object URL between rows. */
async function load(source: Source, address: string, picture: Picture): Promise<void> {
    try {
        picture.url = URL.createObjectURL(await source.picture(address));
        picture.listeners.forEach((l) => l());
    } catch {
        picture.retry = Date.now() + RETRY;
    }
}

/** Loads a picture that some row still shows, once the row has settled and any wait after a failure is over. */
function settle(source: Source, address: string, picture: Picture): void {
    if (picture.url || picture.loading || picture.timer || Date.now() < (picture.retry ?? 0)) return;
    picture.timer = setTimeout(() => {
        picture.timer = undefined;
        picture.loading = true;
        // The row may have scrolled away while waiting for a slot.
        void inTurn(() => (picture.listeners.size ? load(source, address, picture) : Promise.resolve())).finally(() => {
            picture.loading = false;
            // A row may have come back just after its turn was skipped.
            if (picture.listeners.size) settle(source, address, picture);
            else rest(address, picture);
        });
    }, SETTLED);
}

/** Keeps the picture while any one of its rows is still on screen. Each new row tries a failed one again. */
function watch(source: Source, address: string, listener: () => void): () => void {
    const picture: Picture = pictures.get(address) ?? { listeners: new Set() };
    pictures.set(address, picture);
    idle.delete(address);
    picture.listeners.add(listener);
    settle(source, address, picture);
    return () => {
        picture.listeners.delete(listener);
        rest(address, picture);
    };
}

/** The picture at an address, once it is there. Until then, and if it fails, the initials stay. */
export function usePicture(address: string | undefined): string | undefined {
    const source = useSource();
    const subscribe = useCallback(
        (listener: () => void) => (address ? watch(source, address, listener) : () => undefined),
        [source, address],
    );
    return useSyncExternalStore(subscribe, () => address && pictures.get(address)?.url);
}
