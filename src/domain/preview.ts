/** @file Describes messages in a line of plain words, for the chat list, notifications, replies and search. */

import { openText } from "./rich.ts";
import type { Body, Media, Message } from "./types.ts";

/** The caption of a file, with its spoilers covered. */
const captionOf = (b: Media): string | undefined => b.caption && openText(b.caption, b.rich);

/** Stands in for the words of a message that disappears, wherever a copy could outlast it. */
export const EXPIRED = "Disappearing message";

/** A copy of a message that may be saved. What it quotes is left out, because that may be from one that disappears. */
export function lastingCopy(m: Message): Message {
    const copy = { ...m };
    delete copy.replyTo;
    return m.disappears ? { ...copy, body: { kind: "text", text: EXPIRED } } : copy;
}

/** Describes a file in a line, by its caption or else by what it is. */
function mediaText(b: Media): string {
    if (b.kind === "voice") return "Voice message";
    const stand = { image: "Photo", sticker: "Sticker", video: b.loops ? "GIF" : "Video", audio: b.name, file: b.name }[
        b.kind
    ];
    return captionOf(b) ?? stand;
}

/** The first line of a text, or other words if it has none. */
const firstLine = (text: string, otherwise: string): string => /^.+/.exec(text)?.[0] ?? otherwise;

/** Describes a message in plain words, for lists and notifications. */
export function bodyText(b: Body): string {
    switch (b.kind) {
        case "notice":
            return b.text;
        case "text":
            return openText(b.text, b.rich);
        case "image":
        case "sticker":
        case "video":
        case "audio":
        case "file":
        case "voice":
            return mediaText(b);
        case "poll":
            return `Poll: ${b.question}`;
        case "location":
            return firstLine(b.text, "Location");
        case "call":
            return b.video ? "Video call" : "Call";
        case "deleted":
            return b.expired ? "Message disappeared" : "Message deleted";
        case "locked":
            return "Can't be read yet";
        case "unsupported":
            return b.what;
    }
}

/** The line under a chat's name: who wrote last, and what. */
export function previewOf(m: Message, group: boolean): string {
    const text = bodyText(m.body);
    // A failed edit leaves the message itself where it was.
    if (!m.edited && m.delivery === "failed") return `Not sent: ${text}`;
    if (!m.edited && m.delivery === "unknown") return `May not be sent: ${text}`;
    if (m.mine) return `You: ${text}`;
    return group && m.body.kind !== "notice" ? `${firstName(m.senderName)}: ${text}` : text;
}

/** The part of a name before the first space. */
const firstName = (name: string) => name.split(" ", 1)[0] ?? name;

/** What to call a message without words of its own, after "reacted to". */
const THINGS: Partial<Record<Body["kind"], string>> = {
    image: "a photo",
    video: "a video",
    audio: "an audio file",
    voice: "a voice message",
    file: "a file",
    call: "a call",
    poll: "a poll",
    location: "a location",
};

/**
 * Describes a reaction in a line, such as "Dana reacted 👍 to a photo". `to` is missing when the message isn't loaded.
 */
export function reactionText(who: string, emoji: string, to: Message | undefined): string {
    const words = to?.body.kind === "text" ? `“${bodyText(to.body)}”` : to && THINGS[to.body.kind];
    return `${firstName(who)} reacted ${emoji}${words ? ` to ${words}` : ""}`;
}

/** The words of a message that search can find. Undefined if there are none, or they can't be read. */
export function searchable(b: Body): string | undefined {
    if (b.kind === "text" || b.kind === "notice" || b.kind === "location") return b.text || undefined;
    if (b.kind === "poll") return [b.question, ...b.options.map((o) => o.text)].join("\n");
    if (!("mime" in b)) return undefined;
    const name = b.kind === "file" || b.kind === "audio" ? b.name : "";
    return [b.caption, name].filter(Boolean).join(" ") || undefined;
}
