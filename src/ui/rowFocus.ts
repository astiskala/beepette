/** @file Finds the message at a place in the page, and moves the focus between messages. */

import type { TimelineRow } from "../domain/timeline.ts";
import type { Message } from "../domain/types.ts";
import { arrowStep } from "./arrows.ts";
import { rowId } from "./useTarget.ts";

/** The part of the page that holds the messages. */
const log = () => document.querySelector<HTMLElement>("[role=log]");
/** The messages on screen, in order. */
const rowsOf = (el: HTMLElement | null) => [...(el?.querySelectorAll<HTMLElement>("[data-msg]") ?? [])];

/** This message and then the ones around it, the next one first, in case it goes away. */
export function nearest(id: string): string[] {
    const ids = rowsOf(log()).map((r) => r.dataset.msg ?? "");
    const i = ids.indexOf(id);
    return i < 0 ? [id] : [id, ...ids.slice(i + 1, i + 20), ...ids.slice(Math.max(0, i - 20), i).toReversed()];
}

/** Focuses the first of these messages that is still there, or else the list of messages. */
export function focusRow(ids: string[]): void {
    const el = log();
    const rows = new Map(rowsOf(el).map((r) => [r.dataset.msg, r]));
    const row = ids.map((id) => rows.get(id)).find((r) => r !== undefined);
    (row ?? el)?.focus({ preventScroll: !row });
}

/** The message that an element of the page belongs to. */
export function messageAt(rows: TimelineRow[], el: EventTarget | null): Message | undefined {
    const id = el instanceof Element ? el.closest<HTMLElement>("[data-msg]")?.dataset.msg : undefined;
    return rows.find((r) => rowId(r.message) === id)?.message;
}

/** Moves the focus up or down a list of messages, from the list itself to its last. Returns true if it moved. */
export function moveFocus(list: HTMLElement, from: Node, key: string): boolean {
    const step = arrowStep(key);
    const rows = rowsOf(list);
    const row = rows.findIndex((r) => r === from);
    if (!step || (row < 0 && from !== list)) return false;
    const next = row < 0 ? rows.at(-1) : rows[row + step];
    next?.focus();
    return !!next;
}
