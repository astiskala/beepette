export const PARTS = 64;

/**
 * Chats are saved in a fixed number of records, so a record's name says nothing about a chat.
 * This must never change, or a chat could be saved twice under different records.
 */
export function partOf(roomId: string): number {
    let n = 5381;
    for (const c of roomId) n = (n * 33 + c.charCodeAt(0)) >>> 0;
    return n % PARTS;
}
