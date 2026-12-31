/**
 * @file Which chats of the open list are picked, to change several at once. Picking never opens a chat, and changes
 * nothing by itself.
 */

import { create } from "zustand";
import type { Conversation } from "../domain/inbox.ts";
import { useUi } from "./state.ts";

/** What is picked, and how far a change to several chats has come. */
interface Picking {
    /** The ids of the picked conversations. Undefined while the list isn't there to pick from. */
    ids: ReadonlySet<string> | undefined;
    /** Where a range starts, and what was picked before it. */
    from: { id: string; ids: ReadonlySet<string> } | undefined;
    /** A change under way. Until it ends nothing else can be picked. */
    busy: { doing: string; done: number; all: number } | undefined;
}

/** Reads what is picked in a component. */
export const usePicking = create<Picking>()(() => ({ ids: undefined, from: undefined, busy: undefined }));

/** Picks exactly these. */
const pick = (ids: Iterable<string>, id?: string): void => {
    if (usePicking.getState().busy) return;
    const set = new Set(ids);
    usePicking.setState({ ids: set, from: id === undefined ? undefined : { id, ids: set } });
};

/** Lets the person pick chats, with none picked yet. */
export const startPicking = (): void => pick([]);

/** Goes back to the usual list. A change under way goes on. */
export const stopPicking = (): void => usePicking.setState({ ids: undefined, from: undefined });

/** Picks a chat, or leaves it out again. */
export function toggle(id: string): void {
    const ids = usePicking.getState().ids ?? new Set<string>();
    pick(ids.has(id) ? [...ids].filter((x) => x !== id) : [...ids, id], id);
}

/** Picks all of these, or none if they all are. */
export function toggleAll(order: Conversation[]): void {
    pick(pickedOf(order).length === order.length ? [] : order.map((c) => c.id));
}

/** Picks from the chat that was picked last, or else from `start`, up to this one. */
export function pickTo(order: Conversation[], id: string, start: string | undefined): void {
    const { from, busy } = usePicking.getState();
    if (busy) return;
    const at = (x: string | undefined) => order.findIndex((c) => c.id === x);
    const first = [from?.id, start, id].find((x) => at(x) >= 0);
    if (first === undefined) return;
    const base = first === from?.id ? from.ids : new Set<string>();
    const [a, b] = [at(first), at(id)].toSorted((x, y) => x - y);
    const range = order.slice(a, (b ?? 0) + 1).map((c) => c.id);
    usePicking.setState({ ids: new Set([...base, ...range]), from: { id: first, ids: base } });
}

/** The picked chats that the list shows. One that has left it, as a chat does once it is read, no longer counts. */
export const pickedOf = (order: Conversation[], { ids } = usePicking.getState()): Conversation[] =>
    order.filter((c) => ids?.has(c.id));

// Another list has other chats. What was picked must not be changed where the person can't see it.
useUi.subscribe((now, before) => {
    if ((["view", "network", "label", "filter"] as const).some((k) => now[k] !== before[k])) stopPicking();
});
