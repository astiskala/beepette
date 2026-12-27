/** @file Which message another one belongs to: the one it answers, and the one that started its thread. */

import type { MatrixEvent } from "matrix-js-sdk";
import { obj, str } from "../beeper/formats.ts";

/**
 * The id of the message this one answers. In a thread, apps point at the message before as well, for others that don't
 * know threads. Then it is the thread's first message.
 */
export function repliedTo(e: MatrixEvent): string | undefined {
    const relation = obj(e.getWireContent()["m.relates_to"]);
    const fallback = relation.rel_type === "m.thread" && relation.is_falling_back === true;
    return (fallback ? str(relation.event_id) : undefined) ?? e.replyEventId;
}

/** The id of the message that started the thread this one is in. The relation is readable even while the words are locked. */
export function threadIn(e: MatrixEvent): string | undefined {
    const relation = obj(e.getWireContent()["m.relates_to"]);
    const root = relation.rel_type === "m.thread" ? str(relation.event_id) : undefined;
    return root === e.getId() ? undefined : root;
}
