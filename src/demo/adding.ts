/** @file How the demo writes its chats down. */

import type { Chat, Message, Route } from "../domain/types.ts";
import { ME } from "./invented.ts";

/**
 * Adds one chat with these lines: who, what, and how many minutes before the chat's last activity. That was
 * `minutesAgo` minutes before now.
 */
export type Add = (
    id: string,
    name: string,
    accountId: string | Route,
    minutesAgo: number,
    lines: [string, string | Partial<Message>, number?][],
    extra?: Partial<Chat>,
) => void;

/** The others who write in a chat, or the one it is named after if nobody does. */
export function writers(lines: Parameters<Add>[4], name: string): string[] {
    const names = [...new Set(lines.map(([who]) => who).filter((who) => who !== ME))];
    return names.length ? names : [name];
}
