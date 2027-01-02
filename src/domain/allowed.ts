/**
 * @file What the person may do in a chat or with one message, going by what its network declared, and how to put that
 * in words. A missing capability always means no.
 */

import { isBad } from "./standing.ts";
import { inWords } from "./text.ts";
import type { Capabilities, Chat, FileRule, Media, MediaKind, Message } from "./types.ts";

/** What may be done with one message, given its network's rules, its age and who sent it. */
export interface Allowed {
    reply: boolean;
    /** Write in the thread it started, or start one. */
    thread: boolean;
    react: boolean;
    edit: boolean;
    remove: boolean;
    vote: boolean;
}

/** For notes, messages that are still queued, and chats that can't be written to. */
const NOTHING: Allowed = { reply: false, thread: false, react: false, edit: false, remove: false, vote: false };
/** Whether something is still recent enough. Without a limit it always is. */
const within = (at: number, now: number, seconds: number | undefined) =>
    seconds === undefined || now - at < seconds * 1000;

/** Whether a message sent at this time can still be edited. */
export const canEdit = (can: Capabilities, at: number, now: number): boolean =>
    !!can.edit && within(at, now, can.editSeconds);

/** Whether the network takes this reaction. */
export const takesReaction = (can: Capabilities | undefined, key: string): boolean =>
    !can?.reactions || can.reactions.includes(key);

/** What the person can do with one message, going by what the network declared. */
export function allowedFor(m: Message, chat: Chat | undefined, on: boolean, now: number): Allowed {
    const gone = m.body.kind === "deleted" || m.body.kind === "notice";
    if (chat?.route.state !== "clear" || !on || gone || m.queuedId !== undefined) return NOTHING;
    const can = chat.capabilities;
    const reached = !isBad(m.delivery);
    const readable = m.body.kind !== "locked" && m.body.kind !== "unsupported";
    return {
        reply: !!can.reply && reached && readable,
        thread: !!can.thread && reached,
        react: !!can.react && reached,
        edit: m.mine && reached && m.body.kind === "text" && canEdit(can, m.at, now),
        remove: m.mine && !!can.delete && within(m.at, now, can.deleteSeconds),
        vote: !!can.polls && reached && m.body.kind === "poll" && !m.body.ended,
    };
}

/** "15 minutes" or "2 days". */
export function span(seconds: number): string {
    const [size, unit] = (
        [
            [86_400, "day"],
            [3600, "hour"],
            [60, "minute"],
        ] as const
    ).find(([n]) => seconds >= n) ?? [1, "second"];
    const n = Math.round(seconds / size);
    return `${n} ${unit}${n === 1 ? "" : "s"}`;
}

/** Why the person's own words can't be edited, given that they can't. Undefined if it isn't about the network. */
export function whyNoEdit(m: Message, chat: Chat, place: string): string | undefined {
    const sent = m.mine && m.body.kind === "text" && m.queuedId === undefined && !isBad(m.delivery);
    const can = chat.capabilities;
    if (!sent || chat.route.state !== "clear") return undefined;
    return can.edit && can.editSeconds !== undefined
        ? `${place} allows edits for ${span(can.editSeconds)}`
        : `${place} doesn't allow editing`;
}

/** Whether a network takes files of this type. A rule can name a type, a whole family of them, or all. */
const accepts = (rule: FileRule, mime: string): boolean => {
    const plain = mime.replace(/;.*/, "");
    return [mime, plain, `${plain.split("/", 1)[0]}/*`, "*/*"].some((t) => rule.types.includes(t));
};

/** Puts a size limit in words. */
const size = (bytes: number) => `${Math.floor(bytes / 1_048_576)} MB`;

/** Which limit of the network a file goes over, in words. Undefined if it fits. */
function overLimit({ maxBytes, maxSeconds }: FileRule, file: Media, place: string): string | undefined {
    if (maxBytes !== undefined && (file.bytes ?? 0) > maxBytes) {
        return `${place} accepts files up to ${size(maxBytes)}.`;
    }
    if (maxSeconds !== undefined && (file.seconds ?? 0) > maxSeconds) {
        return `${place} accepts recordings up to ${Math.round(maxSeconds)} seconds.`;
    }
    return undefined;
}

/** Whether a file can be sent, with the kind it goes as and whether it still plays as a loop, or the reason it can't. */
export type Fit = { ok: true; kind: MediaKind; loops: boolean; rule: FileRule } | { ok: false; reason: string };

/**
 * Picks how a file can go out here. A picture the network won't take as a picture may still go as a file, and a
 * sticker may go as a picture. A GIF follows the network's rule for those if it has one.
 */
export function fitFile(file: Media, can: Capabilities, place: string): Fit {
    if (!can.files) return { ok: false, reason: `${place} doesn't accept files here.` };
    let reason = `${place} doesn't accept this type of file.`;
    const loop = file.kind === "video" && !!file.loops;
    const ways: (MediaKind | "gif")[] = [
        ...(loop || (file.kind === "image" && file.mime === "image/gif") ? (["gif"] as const) : []),
        ...(file.kind === "sticker" ? (["sticker", "image"] as const) : [file.kind]),
        "file",
    ];
    for (const way of new Set(ways)) {
        const rule = can.files[way];
        if (!rule || !accepts(rule, file.mime)) continue;
        const over = overLimit(rule, file, place);
        if (!over) return { ok: true, kind: way === "gif" ? file.kind : way, loops: loop && way === "gif", rule };
        reason = over;
    }
    return { ok: false, reason };
}

/** What this network doesn't let the person do or only for a while, in words. Empty if there is nothing to know. */
export function limitsOf(can: Capabilities): string {
    const missing = [
        !can.reply && (can.thread ? "replies outside threads" : "replies"),
        !can.react && "reactions",
        !can.edit && "edits",
        !can.delete && "deleting for everyone",
        !can.files && "files",
        !can.polls && "polls",
    ].filter((x) => typeof x === "string");
    const timed = [
        can.edit && can.editSeconds !== undefined && `edit for ${span(can.editSeconds)}`,
        can.delete && can.deleteSeconds !== undefined && `delete for everyone for ${span(can.deleteSeconds)}`,
    ].filter((x) => typeof x === "string");
    return [
        missing.length > 0 && `Not available here: ${inWords(missing)}.`,
        timed.length > 0 && `You can ${inWords(timed)}.`,
    ]
        .filter(Boolean)
        .join(" ");
}

/** Whether the person may change a group's name or description. */
export const canEditGroup = ({ group, route, capabilities }: Chat): boolean =>
    group && route.state === "clear" && !!(capabilities.group?.name ?? capabilities.group?.about);
