/**
 * @file Puts the messages of a conversation in order, also when they come from several merged chats, and works out what
 * to draw around them.
 */

import type { Message } from "./types.ts";

/** A message, and where it belongs between those of other chats. */
interface Placed {
    message: Message;
    /** Its time, or that of a message before it with a faster clock. */
    at: number;
}

/** A chat keeps the order the server gave it. Its clocks only decide where another chat's messages go between. */
function place(messages: Message[]): Placed[] {
    let at = -Infinity;
    return messages.map((message) => ({ message, at: (at = Math.max(at, message.at)) }));
}

/** Combines what each chat of a conversation has loaded. */
export function joinPages(pages: { messages: Message[]; hasOlder: boolean }[]): {
    messages: Message[];
    /** The chats to load older messages of next. */
    next: number[];
    /** One of them holds no message yet. Until then nothing can be called complete. */
    blank: boolean;
} {
    const lists = pages.map((p) => place(p.messages));
    // How far back each chat with more to load reaches. One still waiting to be sent says nothing about that.
    const starts = pages.map((p, i) =>
        p.hasOlder ? (lists[i]?.find((x) => !x.message.queuedId)?.at ?? Infinity) : undefined,
    );
    const known = starts.flatMap((s) => (s === undefined || s === Infinity ? [] : s));
    // Anything older than that would leave silent gaps between chats. A chat by itself can't have any.
    const floor = pages.length > 1 ? Math.max(-Infinity, ...known) : -Infinity;
    const furthest = Math.max(-Infinity, ...starts.flatMap((s) => s ?? []));
    return {
        messages: lists
            .flat()
            .filter((x) => x.at >= floor)
            .sort((a, b) => a.at - b.at)
            .map((x) => x.message),
        next: starts.flatMap((s, i) => (s !== undefined && s === furthest ? i : [])),
        blank: starts.includes(Infinity),
    };
}

/** A calendar day in the person's time zone, from its first moment until the next day's. */
export interface Day {
    from: number;
    to: number;
}

/** The day that a date field names, such as "2026-03-01". Nothing if there is no such day. */
export function dayFrom(field: string): Day | undefined {
    const start = new Date(`${field}T00:00`);
    const from = start.getTime();
    // Counted in days, since some are an hour longer or shorter.
    const to = start.setDate(start.getDate() + 1);
    return Number.isNaN(from) ? undefined : { from, to };
}

/** How a date field names the day of a moment. */
export function fieldOf(at: number): string {
    const d = new Date(at);
    const two = (n: number) => String(n).padStart(2, "0");
    return `${String(d.getFullYear()).padStart(4, "0")}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/**
 * The first message of a day, or else the nearest one: the next after it, or the last there is. Nothing while older
 * messages could still belong to that day, or if there are no messages at all.
 */
export function messageOn(
    day: Day,
    messages: Message[],
    more: boolean,
): { message: Message; fits: "day" | "after" | "before" | "start" } | undefined {
    // One that still waits to be sent stands at the end, however old it is.
    const sent = messages.filter((m) => !m.queuedId);
    const [first] = sent;
    if (!first || (more && first.at >= day.from)) return undefined;
    const that = sent.find((m) => m.at >= day.from && m.at < day.to);
    if (that) return { message: that, fits: "day" };
    const next = sent.find((m) => m.at >= day.to);
    if (next) return { message: next, fits: next === first ? "start" : "after" };
    return { message: sent.at(-1) ?? first, fits: "before" };
}

/** A message with what its place in the chat says about how to draw it. */
export interface TimelineRow {
    message: Message;
    newDay: boolean;
    /** First of a run from one sender on one network. */
    startsRun: boolean;
    endsRun: boolean;
    /** The network differs from the message above. */
    networkChanged: boolean;
}

/** Messages further apart than this, in milliseconds, don't form one run. */
const RUN_GAP = 5 * 60_000;
/** The calendar day of a moment, in the person's time zone. */
const dayOf = (at: number) => new Date(at).toDateString();
/** Whether two messages belong together: one sender, one network and little time between them. */
const sameRun = (a: Message | undefined, b: Message | undefined): boolean =>
    a !== undefined &&
    a.senderId === b?.senderId &&
    a.chatId === b.chatId &&
    a.body.kind !== "notice" &&
    b.body.kind !== "notice" &&
    Math.abs(b.at - a.at) < RUN_GAP &&
    dayOf(a.at) === dayOf(b.at);

/** Works out where days and runs of messages begin and end. */
export function layoutTimeline(messages: Message[]): TimelineRow[] {
    return messages.map((message, i) => {
        const before = messages[i - 1];
        return {
            message,
            newDay: !before || dayOf(before.at) !== dayOf(message.at),
            startsRun: !sameRun(before, message),
            endsRun: !sameRun(message, messages[i + 1]),
            networkChanged: before?.chatId !== message.chatId,
        };
    });
}

/**
 * Leaves out the notes about messages that were deleted or disappeared. One whose deletion may have failed stays, so
 * that the person learns of it, and so does one they went to.
 */
export const withoutDeleted = (messages: Message[], wanted: (m: Message) => boolean): Message[] =>
    messages.filter(
        (m) =>
            m.body.kind !== "deleted" ||
            m.queuedId !== undefined ||
            m.delivery === "failed" ||
            m.delivery === "unknown" ||
            wanted(m),
    );

/**
 * The message a "New" line goes above, going by how many unread messages each chat held when it was opened.
 * Nothing if that message isn't loaded, because the line would then be in the wrong place.
 */
export function firstNew(messages: Message[], unread: Record<string, number>, until: number): Message | undefined {
    let first: Message | undefined;
    for (const [chatId, count] of Object.entries(unread)) {
        if (!count) continue;
        const theirs = messages.filter((m) => m.chatId === chatId && !m.mine && !m.change && m.at <= until);
        const start = theirs.at(-count);
        if (!start) return undefined;
        if (!first || start.at < first.at) first = start;
    }
    return first;
}
