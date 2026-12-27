/** @file Bookmarks, which say only which message is meant. Its words stay where they are, and go when they have to. */

import type { Message } from "./types.ts";

/** A message to come back to. */
export interface Bookmark {
    chatId: string;
    id: string;
    /** When the message was sent. */
    at: number;
}

/** Names a message together with its chat. */
export const markKey = ({ chatId, id }: Pick<Bookmark, "chatId" | "id">): string => `${chatId}\n${id}`;

/** Whether a message has a bookmark. */
export const isMarked = (list: Bookmark[] | undefined, m: Message): boolean =>
    !!list?.some((b) => b.id === m.id && b.chatId === m.chatId);

/**
 * Whether a message can get a bookmark. One that disappears can't, nor one whose words can't be read yet, since it may
 * turn out to disappear. One that is still on its way has no lasting id.
 */
export const canMark = (m: Message): boolean =>
    m.queuedId === undefined &&
    !m.disappears &&
    !m.change &&
    !["waiting", "sending", "failed", "unknown"].includes(m.delivery ?? "sent") &&
    !["deleted", "locked", "notice"].includes(m.body.kind);
