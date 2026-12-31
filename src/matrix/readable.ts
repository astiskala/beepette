/** @file What the search index has to know about an event to keep it, or to read it again. */

import type { MatrixEvent } from "matrix-js-sdk";
import { disappears } from "./messages.ts";

/** What to keep in mind about an event that was read. It is read again when any of it changes. */
export const stateOf = (e: MatrixEvent) =>
    [e.getId(), e.status, e.getType(), e.isRedacted(), e.isDecryptionFailure(), e.replacingEvent()?.getId()].join(" ");

/** Whether a message may be kept for now. Without a known end it might stay here after the network deleted it. */
export const lasts = (e: MatrixEvent): boolean => {
    const end = disappears(e);
    return !end || (end.at !== undefined && end.at > Date.now());
};
