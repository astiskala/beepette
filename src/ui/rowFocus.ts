/** @file Moves the focus to another message when the one that had it goes away. */

/** The part of the page that holds the messages. */
const log = () => document.querySelector<HTMLElement>("[role=log]");
/** The messages on screen, in order. */
const rowsOf = (el: HTMLElement | null) => [...(el?.querySelectorAll<HTMLElement>("[data-msg]") ?? [])];

/** This message and then the ones around it, the next one first, in case it goes away. */
export function nearest(id: string): string[] {
    const ids = rowsOf(log()).map((r) => r.dataset.msg ?? "");
    const i = ids.indexOf(id);
    return i < 0 ? [id] : [id, ...ids.slice(i + 1, i + 20), ...ids.slice(Math.max(0, i - 20), i).reverse()];
}

/** Focuses the first of these messages that is still there, or else the list of messages. */
export function focusRow(ids: string[]): void {
    const el = log();
    const rows = new Map(rowsOf(el).map((r) => [r.dataset.msg, r]));
    const row = ids.map((id) => rows.get(id)).find((r) => r !== undefined);
    (row ?? el)?.focus({ preventScroll: !row });
}
