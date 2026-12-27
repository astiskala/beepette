/** @file Moves pinned chats around in the one order that all of Beeper's apps share. */

/**
 * Puts some pinned chats in a new order. Pins that aren't shown now, such as those of another network, keep their
 * places in the list, and pins the list doesn't have yet go at the end.
 */
export function rearranged(list: readonly string[], shown: readonly string[]): string[] {
    const moving = new Set(shown);
    const next = [...moving].values();
    const known = new Set(list);
    return [...known, ...[...moving].filter((id) => !known.has(id))].map((id) =>
        moving.has(id) ? (next.next().value ?? id) : id,
    );
}

/** Moves one pin to the place of another. The ones between them move up. */
export function moved(pins: readonly string[], id: string, to: number): string[] {
    const rest = pins.filter((p) => p !== id);
    return [...rest.slice(0, to), id, ...rest.slice(to)];
}
