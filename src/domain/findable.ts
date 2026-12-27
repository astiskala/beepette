/** @file What search keeps of a message, and how results can be narrowed. */

import { searchable } from "./preview.ts";
import { hasLink, linksIn } from "./shared.ts";
import type { Body, Message } from "./types.ts";

/** What a message can hold besides words, as far as search tells it apart. */
export type Kind = "image" | "video" | "file" | "voice" | "link";

/** One message as search keeps it. */
export interface Entry {
    chatId: string;
    id: string;
    at: number;
    sender: string;
    /** Empty for a file without words. */
    text: string;
    /** The person sent it, from any device. */
    mine?: true;
    /** What it is, if it is a file. */
    kind?: Exclude<Kind, "link">;
    /** Holds a web address. */
    link?: true;
    /** When a disappearing message must be gone. */
    until?: number;
    /** Its author's id. Only they can change it. */
    by?: string;
    /** The edit these words are from. */
    edit?: { id: string; at: number };
}

/** Narrows a search. Everything given has to fit, and of `kinds` any one. */
export interface Narrow {
    /** Part of the sender's name. */
    sender?: string;
    /** Only the person's own messages, or only those of others. */
    mine?: boolean;
    kinds?: Kind[];
    /** From this moment on. */
    from?: number;
    /** Before this moment. */
    before?: number;
    /** Only messages with a bookmark. */
    bookmarked?: true;
    /** Only these messages, each named with its chat. The index is told this, and doesn't know of bookmarks. */
    only?: string[];
}

/** What kind of file a message is. Stickers aren't offered, and an audio file counts as a file. */
function kindOf({ kind }: Body): Entry["kind"] {
    if (kind === "image" || kind === "video" || kind === "file" || kind === "voice") return kind;
    return kind === "audio" ? "file" : undefined;
}

/** What to keep of a message. Undefined if there is nothing to find it by. */
export function entryOf(m: Message): Entry | undefined {
    const text = searchable(m.body);
    const kind = kindOf(m.body);
    if (text === undefined && !kind) return undefined;
    const until = m.disappears?.at;
    return {
        ...{ chatId: m.chatId, id: m.id, at: m.at, sender: m.senderName, by: m.senderId, text: text ?? "" },
        ...(m.mine ? { mine: true } : {}),
        ...(kind ? { kind } : {}),
        ...(linksIn(m.body).length ? { link: true } : {}),
        ...(until === undefined ? {} : { until }),
    };
}

/** The same message with other words. */
export function reworded(e: Entry, text: string, edit: { id: string; at: number }): Entry {
    const next: Entry = { ...e, text, edit, link: true };
    if (!hasLink(text)) delete next.link;
    return next;
}

/** Completes an entry that was saved before search told senders and links apart. */
export const completed = (e: Entry): Entry => ({
    ...e,
    ...(e.sender === "You" ? { mine: true } : {}),
    ...(hasLink(e.text) ? { link: true } : {}),
});
