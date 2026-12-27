/** @file The lists of chats that the rail and the menu offer. */

import { Archive, Clock, Inbox, Mail, SquareArrowDown, UserPlus, type LucideIcon } from "lucide-react";
import { listFor, unreadTotals, type Conversation, type Scope, type View } from "../domain/inbox.ts";

/**
 * A list that the rail and the menu offer. The count is of chats, and only for the lists of unread, snoozed and
 * requests.
 */
export interface ViewItem {
    id: View;
    label: string;
    icon: LucideIcon;
    count: number;
    /** The number that opens it. */
    key: string;
}

/** The lists in display order, which is also the order of their number keys. */
const VIEWS: [View, string, LucideIcon][] = [
    ["inbox", "Inbox", Inbox],
    ["unread", "Unread", Mail],
    ["low", "Low priority", SquareArrowDown],
    ["snoozed", "Snoozed", Clock],
    ["requests", "Requests", UserPlus],
    ["archive", "Archive", Archive],
];

/** The list a number key opens. */
export const viewAt = (key: string): View | undefined =>
    /^[1-9]$/.test(key) ? VIEWS[Number(key) - 1]?.[0] : undefined;

/** The lists to offer. Snoozed chats and requests have a place only when there are some. */
export function viewsFor(all: Conversation[], scope: Scope, current: View): ViewItem[] {
    const size = (view: View) => {
        const { pinned, rest } = listFor(all, view, scope);
        return pinned.length + rest.length;
    };
    const { all: every, byNetwork, byLabel } = unreadTotals(all);
    const unread = scope.label ? byLabel.get(scope.label) : scope.network ? byNetwork.get(scope.network) : every;
    const counts: Partial<Record<View, number>> = {
        unread: unread ?? 0,
        snoozed: size("snoozed"),
        requests: size("requests"),
    };
    return VIEWS.flatMap(([id, label, icon], i) => {
        const count = counts[id] ?? 0;
        const rare = id === "snoozed" || id === "requests";
        return rare && !count && id !== current ? [] : [{ id, label, icon, count, key: String(i + 1) }];
    });
}
