/** @file What a message search is narrowed to, as the person chose it, and what that means for the index. */

import type { Kind, Narrow } from "./findable.ts";
import type { Conversation, Directory } from "./inbox.ts";

/** The choices for a search. What is missing isn't narrowed. */
export interface SearchFilter {
    network?: string;
    /** One account on a network. Never set along with `network`. */
    account?: string;
    who?: "direct" | "groups";
    /** Never `me` along with a sender. */
    by?: "me" | "others";
    /** Part of a name. */
    sender?: string;
    /** Never empty. */
    kinds?: Kind[];
    /** The first day, as 2026-01-31 in the person's own time. */
    from?: string;
    /** The last day, which counts too. */
    to?: string;
    /** Only messages with a bookmark. */
    bookmarked?: true;
}

/** When a day starts here, some days later if asked. Undefined if there is no such day. */
export function startOf(day: string | undefined, later = 0): number | undefined {
    const [, y, m, d] = /^(\d{4})-(\d\d)-(\d\d)$/.exec(day ?? "") ?? [];
    if (!y || !m || !d) return undefined;
    const date = new Date(Number(y), Number(m) - 1, Number(d));
    if (date.getMonth() !== Number(m) - 1) return undefined;
    // Counted in days, since the clocks change on some of them.
    date.setDate(date.getDate() + later);
    return date.getTime();
}

/** How a date field names the day of a moment. */
export function fieldOf(at: number): string {
    const d = new Date(at);
    const two = (n: number) => String(n).padStart(2, "0");
    return `${String(d.getFullYear()).padStart(4, "0")}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/** What the index has to look at in each message. Undefined if everything fits. */
export function narrowOf({ by, sender, kinds, from, to, bookmarked }: SearchFilter): Narrow | undefined {
    const [first, end] = [startOf(from), startOf(to, 1)];
    const narrow: Narrow = {
        ...(by ? { mine: by === "me" } : {}),
        ...(sender?.trim() ? { sender: sender.trim() } : {}),
        ...(kinds?.length ? { kinds } : {}),
        ...(first === undefined ? {} : { from: first }),
        ...(end === undefined ? {} : { before: end }),
        ...(bookmarked ? { bookmarked } : {}),
    };
    return Object.keys(narrow).length ? narrow : undefined;
}

/**
 * The chats to search, by id. Undefined means all of them. Of a merged chat only those on the chosen network count. A
 * chat whose account isn't certain is left out when a network or account is chosen.
 */
export function chatsToSearch(
    { network, account, who }: SearchFilter,
    all: Conversation[],
    { accounts }: Directory,
): string[] | undefined {
    if (!network && !account && !who) return undefined;
    return all
        .filter((c) => !who || c.group === (who === "groups"))
        .flatMap((c) => c.chats)
        .filter(({ route }) => {
            if (!network && !account) return true;
            if (route.state !== "clear") return false;
            return account ? route.accountId === account : accounts.get(route.accountId)?.networkId === network;
        })
        .map((c) => c.id);
}
