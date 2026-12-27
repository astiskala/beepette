/**
 * @file Spreads what is saved about chats over a fixed number of records, so that a small change doesn't rewrite
 * everything.
 */

/** How many records the saved sync and the search index are each split over. Like `partOf`, it must never change. */
export const PARTS = 64;

/**
 * The record that a chat is saved in. Its number is fixed by the chat's id, and says nothing about the chat.
 * This must never change, or a chat could be saved twice under different records.
 */
export function partOf(roomId: string): number {
    let n = 5381;
    for (const c of roomId) n = (n * 33 + c.charCodeAt(0)) >>> 0;
    return n % PARTS;
}
