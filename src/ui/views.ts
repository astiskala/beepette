/** @file The lists of chats that the rail and the menu offer. */

import { Archive, AtSign, Clock, Inbox, Send, SquareArrowDown, UserPlus, type LucideIcon } from "lucide-react";
import { listFor, type Conversation, type Scope, type View } from "../domain/inbox.ts";

/**
 * A list that the rail and the menu offer. The count is of chats, and only for the lists of snoozed ones and requests.
 * For the outbox and Activity it is of messages.
 */
export interface ViewItem {
    id: View;
    label: string;
    icon: LucideIcon;
    count: number;
    /** The number that opens it. */
    key: string;
}

/**
 * The lists in display order, with their number keys: what is new, then chats that were set aside. The outbox is last,
 * so that the others stay where they are when it comes and goes.
 */
const VIEWS: [View, string, LucideIcon, string][] = [
    ["inbox", "Inbox", Inbox, "1"],
    ["activity", "Activity", AtSign, "2"],
    ["requests", "Requests", UserPlus, "3"],
    ["low", "Low priority", SquareArrowDown, "4"],
    ["snoozed", "Snoozed", Clock, "5"],
    ["archive", "Archive", Archive, "6"],
    ["outbox", "Outbox", Send, "7"],
];

/** The list a number key opens. */
export const viewAt = (key: string): View | undefined => VIEWS.find(([, , , k]) => k === key)?.[0];

/** The lists that only have a place when there is something in them. */
const RARE: View[] = ["snoozed", "requests", "outbox"];

/** How many messages the lists of messages have to show: those that haven't arrived, and what is new in Activity. */
export type MessageCounts = Record<"outbox" | "activity", number>;

/** The lists to offer. */
export function viewsFor(all: Conversation[], scope: Scope, current: View, messages: MessageCounts): ViewItem[] {
    const size = (view: View) => {
        const { pinned, rest } = listFor(all, view, scope);
        return pinned.length + rest.length;
    };
    const counts: Partial<Record<View, number>> = {
        snoozed: size("snoozed"),
        requests: size("requests"),
        ...messages,
    };
    return VIEWS.flatMap(([id, label, icon, key]) => {
        const count = counts[id] ?? 0;
        return RARE.includes(id) && !count && id !== current ? [] : [{ id, label, icon, count, key }];
    });
}
