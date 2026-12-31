/**
 * @file What the other people in a chat are doing: who is typing, and who has read what. Bridges report it the way any
 * Matrix app would.
 */

import { isBad } from "../domain/standing.ts";
import type { MatrixEvent, Room } from "matrix-js-sdk";
import { roleOf } from "../beeper/formats.ts";
import type { Message } from "../domain/types.ts";
import { bridgesOf, orderOf } from "./rooms.ts";
import type { Latest } from "./saved.ts";

/**
 * Gives a way to name people in this chat. It gives nothing for the person themself, for bots, and for anyone the chat
 * doesn't know.
 */
function nameOther(room: Room, me: string): (userId: string) => string[] {
    const bots = bridgesOf(room).flatMap((b) => b.bot ?? []);
    return (userId) => {
        const member = room.getMember(userId);
        const known = member && roleOf(userId, me, member.events.member?.getContent() ?? {}, bots) === "person";
        return known ? [member.rawDisplayName] : [];
    };
}

/** The names of the people who are typing in a chat. */
export function typingIn(room: Room, me: string): string[] {
    const nameOf = nameOther(room, me);
    return room.getMembers().flatMap((m) => (m.typing ? nameOf(m.userId) : []));
}

/**
 * Who has read the newest message of a chat, by name. If it isn't loaded, only a receipt on it counts, or one on an
 * event that the server placed after it, because what is loaded can also be older.
 */
export function readersOf(room: Room, { id, order }: Pick<Latest, "id" | "order">, me: string): string[] {
    const events = room.getLiveTimeline().getEvents();
    const at = events.findLastIndex((e) => e.getId() === id);
    const isAfter = (e: MatrixEvent) => order !== undefined && (orderOf(e) ?? -Infinity) > order;
    const from = at < 0 ? events.filter(isAfter) : events.slice(at);
    const onIt = at < 0 ? room.getMembers().filter((m) => room.getReadReceiptForUserId(m.userId)?.eventId === id) : [];
    const readers = new Set([...onIt.map((m) => m.userId), ...from.flatMap((e) => room.getUsersReadUpTo(e))]);
    return [...readers].flatMap(nameOther(room, me)).toSorted((a, b) => a.localeCompare(b));
}

/**
 * Adds to the person's own messages who has read them. Someone who has read a message has seen everything above it, so
 * this goes from the newest up.
 */
export function withReaders(room: Room, messages: Message[], me: string): Message[] {
    const nameOf = nameOther(room, me);
    const seen = new Map<string, string[]>();
    const known = new Set<string>();
    let names: string[] = [];
    for (const e of room.getLiveTimeline().getEvents().toReversed()) {
        const fresh = room.getUsersReadUpTo(e).filter((id) => !known.has(id));
        for (const id of fresh) known.add(id);
        const more = fresh.flatMap(nameOf);
        if (more.length) names = [...names, ...more].toSorted((a, b) => a.localeCompare(b));
        const id = e.getId();
        if (id && names.length) seen.set(id, names);
    }
    return messages.map((m) => {
        const by = m.mine && !isBad(m.delivery) && m.body.kind !== "deleted" ? seen.get(m.id) : undefined;
        return by ? { ...m, seen: by } : m;
    });
}
