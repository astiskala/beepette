/** @file What a chat holds besides words: pictures, files, links and contact cards. */

import type { Body, Message, Rich, Media } from "./types.ts";

/** A link, and the newest message that holds it. */
interface SharedLink {
    href: string;
    message: Message;
}

/** What people sent in a chat, sorted by kind. */
export interface Shared {
    /** Photos and videos. */
    pictures: Message[];
    files: Message[];
    links: SharedLink[];
}

/** A web address in plain words, without the punctuation that ends the sentence. */
const ADDRESS = /https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]']/gu;
/** The same, to find out whether there is one. It keeps no place between uses. */
const ONE = new RegExp(ADDRESS, "u");

/** The addresses in formatted text, both written out and behind other words. */
const linked = (nodes: Rich[]): string[] =>
    nodes.flatMap((n) => {
        if (typeof n === "string") return n.match(ADDRESS) ?? [];
        return n.tag === "a" && n.href ? [n.href] : linked(n.children);
    });

/** Whether plain words hold a web address. */
export const hasLink = (text: string): boolean => ONE.test(text);

/** Every web address that a message holds. */
export function linksIn(body: Body): string[] {
    const rich = "rich" in body ? body.rich : undefined;
    if (rich) return linked(rich);
    const caption = "caption" in body ? body.caption : undefined;
    const text = body.kind === "text" || body.kind === "location" ? body.text : caption;
    return text?.match(ADDRESS) ?? [];
}

/** What these messages hold besides words, newest first. A link sent more than once shows where it was sent last. */
export function sharedIn(messages: Message[]): Shared {
    const newest = messages.toReversed();
    const links = new Map<string, Message>();
    for (const m of newest) for (const href of linksIn(m.body)) if (!links.has(href)) links.set(href, m);
    return {
        pictures: newest.filter((m) => m.body.kind === "image" || m.body.kind === "video"),
        files: newest.filter((m) => m.body.kind === "file" || m.body.kind === "audio"),
        links: [...links].map(([href, message]) => ({ href, message })),
    };
}

/** A card is a few hundred bytes, or some more with a portrait. Anything bigger stays a file. */
export const BIGGEST_CARD = 1e6;

/** Whether a file is a contact card, small enough to read by itself. */
export const isContact = ({ mime, name, bytes = 0 }: Media): boolean =>
    bytes <= BIGGEST_CARD &&
    (/^text\/(?:x-)?vcard\b/i.test(mime) ||
        (/^(?:text\/plain|application\/octet-stream)?$/i.test(mime) && /\.vcf$/i.test(name)));
