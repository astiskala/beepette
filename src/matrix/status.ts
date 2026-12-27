/** @file What the page is told about the connection. */

import type { Status } from "../source/source.ts";

/** Shown while the connection works but nothing can be saved. */
export const CANT_SAVE = "Up to date, but this browser can't save. Its storage may be full";

/** Adds what else is known: that the outbox can't be saved, and when the connection last worked. */
export function statusWith({ kind, text, ...rest }: Status, unsaved: boolean, last: number | undefined): Status {
    const live = kind === "live";
    const words = live && unsaved ? CANT_SAVE : text;
    return {
        kind,
        text: words,
        ...rest,
        ...(unsaved || words === CANT_SAVE ? { trouble: true } : {}),
        ...(live || last === undefined ? {} : { last }),
    };
}
