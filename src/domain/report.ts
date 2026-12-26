import type { Chat } from "./types.ts";

/** Only browser details, app status and counts. Never include chat names, ids or messages. */
interface Facts {
    browser: string;
    changes: string;
    status: string;
    storedBytes?: number | undefined;
    unsent: number;
}

/** What is worth knowing about a problem, in lines the person can read before they pass it on. */
export function reportOn(
    held: { chats: Chat[]; merged: unknown[]; networks: unknown[]; accounts: unknown[] },
    { browser, changes, status, storedBytes, unsent }: Facts,
): string {
    const { chats } = held;
    const count = (ok: (c: Chat) => boolean) => chats.filter(ok).length;
    const lines: [string, string | number][] = [
        ["Browser", browser],
        ["Connection", status],
        ["Sending and changes", changes],
        ["Stored in this browser", storedBytes === undefined ? "unknown" : `${Math.round(storedBytes / 1e6)} MB`],
        ["Not sent", unsent],
        ["Networks", held.networks.length],
        ["Accounts", held.accounts.length],
        ["Chats", chats.length],
        ["Merged chats", held.merged.length],
        ["Groups", count((c) => c.group)],
        ["Archived", count((c) => c.archived)],
        ["Unread", count((c) => c.unread > 0 || c.markedUnread)],
        ["Requests", count((c) => c.aside === "request")],
        ["Hidden by a rule", count((c) => c.aside === "hidden")],
        ["Without a clear network", count((c) => c.route.state !== "clear")],
        ["Biggest group", Math.max(0, ...chats.map((c) => c.participants.length))],
    ];
    return `Beepette report\n\n${lines.map(([what, n]) => `${what}: ${n}`).join("\n")}\n`;
}
