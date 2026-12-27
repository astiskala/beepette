/** @file The filters for the chat list, and what they are called. */

import type { Filter } from "../domain/filter.ts";

/** The kinds of chat to choose from. An empty id leaves this part of the filter off. */
export const WHO = [
    { id: "", label: "Any kind of chat" },
    { id: "direct", label: "Direct chats" },
    { id: "groups", label: "Groups" },
] as const;
/** What to choose about the state of a chat. An empty id leaves this part of the filter off. */
export const WHAT = [
    { id: "", label: "All chats" },
    { id: "unanswered", label: "Unanswered" },
    { id: "drafts", label: "Drafts" },
] as const;

/** Names what the filter leaves, such as "Unanswered, groups". Empty when it is off. */
export function filterName({ who, what }: Filter): string {
    const names = [WHAT.find((x) => x.id === what), WHO.find((x) => x.id === who)].flatMap((x) => x?.label ?? []);
    return names.map((n, i) => (i ? n.toLowerCase() : n)).join(", ");
}

/** The single filters, for the palette. */
export const FILTERS: { label: string; filter: Filter }[] = [
    { label: "Show only unanswered chats", filter: { what: "unanswered" } },
    { label: "Show only chats with drafts", filter: { what: "drafts" } },
    { label: "Show only direct chats", filter: { who: "direct" } },
    { label: "Show only groups", filter: { who: "groups" } },
];
