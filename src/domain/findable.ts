/** @file What search keeps of a message, and how results can be narrowed. */

import { searchable } from "./preview.ts";
import { holdsSpoiler } from "./rich.ts";
import { hasLink, linksIn } from "./shared.ts";
import type { Body, Message } from "./types.ts";

/** What a message can hold besides words, as far as search tells it apart. */
export type Kind = "image" | "video" | "file" | "voice" | "link";

/** How a message relates to the person, as far as the message itself says. */
export interface About {
    /** The message it answers. */
    to?: string;
    /** That one is known to be the person's. Otherwise it may still turn out to be, once it was read. */
    answers?: true;
    /**
     * Whether it names the person. "perhaps" is for a reply that only lists them, since apps also put whoever a reply
     * answers on that list.
     */
    names?: "surely" | "perhaps";
    /** The message that started the thread it is in. */
    thread?: string;
}

/** One message as search keeps it. */
export interface Entry extends About {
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
    /** A sticker has nothing to search for. It is only kept if it answers something, names the person or is in a thread. */
    sticker?: true;
    /** Holds a web address. */
    link?: true;
    /** Parts of its words are covered in the chat, so they only show when someone searches for them. */
    spoils?: true;
    /** It came unencrypted in an encrypted chat. */
    unencrypted?: true;
    /** When a disappearing message must be gone. */
    until?: number;
    /** Its author's id. Only they can change it. */
    by?: string;
    /** The edit these words are from. */
    edit?: { id: string; at: number };
}

/** Narrows a search. Everything given has to fit, and of `kinds` any one. */
export interface Narrow {
    /**
     * The person chose by network, account or kind which chats to search. That is a search even without words, unlike
     * one that only happens in the open chat.
     */
    chosen?: true;
    /** Part of the sender's name. */
    sender?: string;
    /** Only the person's own messages, or only those of others. */
    mine?: boolean;
    kinds?: Kind[];
    /** From this moment on. */
    from?: number;
    /** Before this moment. */
    before?: number;
}

/** What kind of file a message is. Stickers aren't offered, and an audio file counts as a file. */
function kindOf({ kind }: Body): Entry["kind"] {
    if (kind === "image" || kind === "video" || kind === "file" || kind === "voice") return kind;
    return kind === "audio" ? "file" : undefined;
}

/** What to keep of a message, along with how it relates to the person. Undefined if there is nothing to find it by. */
export function entryOf(m: Message, about: About = {}): Entry | undefined {
    const text = searchable(m.body);
    const kind = kindOf(m.body);
    const sticker = m.body.kind === "sticker" && text === undefined;
    const relates = about.to !== undefined || about.names !== undefined || about.thread !== undefined;
    if (text === undefined && !kind && !(sticker && relates)) return undefined;
    const until = m.disappears?.at;
    return {
        chatId: m.chatId,
        id: m.id,
        at: m.at,
        sender: m.senderName,
        by: m.senderId,
        text: text ?? "",
        ...about,
        ...(m.mine ? { mine: true } : {}),
        ...(sticker ? { sticker } : {}),
        ...("rich" in m.body && holdsSpoiler(m.body.rich) ? { spoils: true } : {}),
        ...(m.unencrypted ? { unencrypted: true } : {}),
        ...(kind ? { kind } : {}),
        ...(linksIn(m.body).length ? { link: true } : {}),
        ...(until === undefined ? {} : { until }),
    };
}

/** The same message with other words, which may name the person or not. */
export function reworded(e: Entry, text: string, names: About["names"], edit: { id: string; at: number }): Entry {
    const next: Entry = { ...e, text, edit, link: true, ...(names ? { names } : {}) };
    if (!hasLink(text)) delete next.link;
    if (!names) delete next.names;
    return next;
}

/** Completes an entry that was saved before search told senders and links apart. */
export const completed = (e: Entry): Entry => ({
    ...e,
    ...(e.sender === "You" ? { mine: true } : {}),
    ...(hasLink(e.text) ? { link: true } : {}),
});
