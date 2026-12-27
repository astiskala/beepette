/** @file Reads contact cards (vCard files), so that a chat can show who is in them. */

import ICAL from "ical.js";

/** Someone in a contact card. */
export interface Contact {
    name: string;
    company?: string;
    /** Phone numbers and email addresses, as they are written. */
    ways: { kind: "phone" | "email"; value: string }[];
}

/** More than this on one card is no longer something to read in a chat. */
const MOST = 20;

/** The first piece of text in a value. A company also lists its departments there. */
const textIn = (value: unknown): string => {
    const first: unknown = Array.isArray(value) ? value[0] : value;
    return typeof first === "string" ? first.trim() : "";
};

/** Reads one card, or nothing if it names nobody and has no way to reach them. */
function contactFrom(card: unknown): Contact[] {
    const fields: unknown = Array.isArray(card) ? card[1] : undefined;
    if (!Array.isArray(fields)) return [];
    const all = (name: string) =>
        fields.flatMap((f: unknown) => (Array.isArray(f) && f[0] === name && textIn(f[3]) ? [textIn(f[3])] : []));
    const ways = [
        ...all("tel").map((value) => ({ kind: "phone" as const, value: value.replace(/^tel:/i, "") })),
        ...all("email").map((value) => ({ kind: "email" as const, value })),
    ];
    const company = all("org")[0];
    const name = all("fn")[0] ?? company ?? ways[0]?.value;
    return name ? [{ name, ...(company && company !== name ? { company } : {}), ways: ways.slice(0, MOST) }] : [];
}

/** Reads the people in a vCard file, which can hold several. Throws if it isn't one. */
export function contactsIn(text: string): Contact[] {
    const read: unknown = ICAL.parse(text);
    // One card comes by itself, and several come in a list.
    const cards = Array.isArray(read) && typeof read[0] === "string" ? [read] : read;
    return Array.isArray(cards) ? cards.slice(0, MOST).flatMap(contactFrom) : [];
}
