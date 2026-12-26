import { isEqual } from "es-toolkit";
import type { Message } from "./types.ts";

/** Keeps the object of every message in which nothing changed, so that the screen only draws the others again. */
export function keepSame(before: readonly Message[], now: readonly Message[]): Message[] {
    const old = new Map(before.map((m) => [m.id, m]));
    return now.map((m) => {
        const known = old.get(m.id);
        return known && isEqual(known, m) ? known : m;
    });
}
