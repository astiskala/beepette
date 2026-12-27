import { useEffect, useState } from "react";
import type { Source } from "../source/source.ts";
import { useSource } from "./data.ts";
import { turns } from "./turns.ts";

/**
 * How long a row has to stay before its picture loads, in milliseconds. This skips the rows that only fly past while
 * scrolling.
 */
const SETTLED = 120;
/** How long until a picture that failed is tried again, in milliseconds, for example once the connection is back. */
const RETRY = 5 * 60_000;

const inTurn = turns(6);
/** The addresses of the loaded pictures. They are a few kilobytes each, so all of them stay until the page closes. */
const known = new Map<string, string>();
/** When each picture that couldn't be loaded was last tried. */
const failed = new Map<string, number>();
const loading = new Map<string, Promise<void>>();

/** Loads a profile picture, once for everyone who asks for it at the same time. */
function load(source: Source, address: string): Promise<void> {
    const now =
        loading.get(address) ??
        inTurn(() => source.picture(address))
            .then(
                (picture) => void known.set(address, URL.createObjectURL(picture)),
                () => void failed.set(address, Date.now()),
            )
            .finally(() => loading.delete(address));
    loading.set(address, now);
    return now;
}

/** The picture at an address, once it is there. Until then, and if it fails, the initials stay. */
export function usePicture(address: string | undefined): string | undefined {
    const source = useSource();
    const [, redraw] = useState(0);
    useEffect(() => {
        if (!address || known.has(address) || Date.now() - (failed.get(address) ?? 0) < RETRY) return;
        let on = true;
        const timer = setTimeout(() => {
            void load(source, address).then(() => on && redraw((n) => n + 1));
        }, SETTLED);
        return () => {
            on = false;
            clearTimeout(timer);
        };
    }, [source, address]);
    return address && known.get(address);
}
