import type { Chat } from "../domain/types.ts";
import { ACCOUNTS, DAY, FIRST, FULL, LAST, LINES, people, pick, random } from "./invented.ts";

/** A few more chats for the inbox, and a long archive. */
export function olderChats(now: number, count: number): Chat[] {
    const r = random(7);
    return Array.from({ length: count }, (_, i) => {
        const name = `${pick(FIRST, r())} ${pick(LAST, r())}`;
        const account = pick(ACCOUNTS, r() ** 1.6);
        const at = now - (2 + i * 0.6 + r()) * DAY;
        return {
            id: `gen-${i}`,
            name,
            group: false,
            route: { state: "clear", accountId: account.id },
            participants: people(name),
            capabilities: FULL,
            archived: i >= 14,
            lowPriority: false,
            muted: false,
            unread: 0,
            markedUnread: false,
            mentions: 0,
            lastActivity: at,
            lastMessage: { at, mine: false },
            preview: pick(LINES, r()),
        };
    });
}
