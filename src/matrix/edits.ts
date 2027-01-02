/** @file Which edits count for a message, and what it says with them. */

import type { MatrixEvent } from "matrix-js-sdk";
import type { Json } from "../beeper/formats.ts";

/**
 * Whether an edit may change its message. The server could make up one that isn't encrypted, so an encrypted message only
 * takes encrypted edits. One that is still being sent here isn't encrypted yet.
 */
export const mayChange = (edit: MatrixEvent, e: MatrixEvent): boolean =>
    edit.getSender() === e.getSender() && (!e.isEncrypted() || edit.isEncrypted() || edit.status !== null);

/** The edit that counts for a message. The library also takes one that may not change it. */
export function editOf(e: MatrixEvent): MatrixEvent | null {
    const edit = e.replacingEvent();
    return edit && mayChange(edit, e) ? edit : null;
}

/** Whether an event is an edit of another one. */
export const isEdit = (e: MatrixEvent) => e.getRelation()?.rel_type === "m.replace";

/** Whether an event is an edit of this message. Only the author of a message can change it. */
export const isEditOf = (edit: MatrixEvent, e: MatrixEvent): boolean =>
    isEdit(edit) && !edit.isRedacted() && edit.getRelation()?.event_id === e.getId() && mayChange(edit, e);

/**
 * Applies an edit to its message, if that is in this page. Pages come newest first, so the first edit of a message is
 * the one that counts.
 */
export function applyEdit(edit: MatrixEvent, page: MatrixEvent[]): void {
    const target = page.find((e) => isEditOf(edit, e));
    if (target && !target.replacingEvent()) target.makeReplaced(edit);
}

/** What a message says. An edit that is still locked would only hide the words that can be read. */
export function contentOf(e: MatrixEvent): Json {
    const edit = editOf(e);
    return e.replacingEvent() && (!edit || isLocked(edit)) ? e.getOriginalContent() : e.getContent();
}
/** Whether an event is still encrypted, because its key is missing or it wasn't tried yet. */
export const isLocked = (e: MatrixEvent | null): boolean =>
    !!e && (e.isDecryptionFailure() || e.getType() === "m.room.encrypted");
