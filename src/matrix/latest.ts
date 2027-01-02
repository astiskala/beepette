/**
 * @file What a chat list needs to know about the newest messages: what was said last, what is unread, and what has been
 * deleted or disappeared since.
 */

import { NotificationCountType, type MatrixClient, type MatrixEvent, type Room } from "matrix-js-sdk";
import { moment, str, obj } from "../beeper/formats.ts";
import { EXPIRED, previewOf } from "../domain/preview.ts";
import { isBad, progressOf } from "../domain/standing.ts";
import type { Message, Progress } from "../domain/types.ts";
import type { Lookups } from "./lookups.ts";
import { deliveryIn, toMessage } from "./messages.ts";
import { readersOf } from "./others.ts";
import * as rooms from "./rooms.ts";
import type { Latest } from "./saved.ts";

const DELETED = previewOf({ body: { kind: "deleted" } } as Message, false);
/** The longest wait a browser can time, in milliseconds. */
const LONGEST_WAIT = 2 ** 31 - 1;

/** The events in what is loaded that delete a message, by the id of that message. It may not be loaded itself. */
function removalsIn(room: Room): Map<string, MatrixEvent> {
    const events = room.getLiveTimeline().getEvents();
    const removals = events.filter((e) => e.getWireType() === "m.room.redaction");
    return new Map(
        removals.flatMap((e) => {
            const id = str(e.event.redacts) ?? str(obj(e.getContent()).redacts);
            return id === undefined ? [] : [[id, e] as const];
        }),
    );
}

/** Messages deleted in what is loaded, whether or not they are loaded themselves. */
export const deletedIn = (room: Room): Set<string> => new Set(removalsIn(room).keys());

/**
 * How many messages of others came after the read receipt. Nothing if the message it is on isn't loaded, because there
 * may be more.
 */
export function sinceReceipt(room: Room, me: string, settled: (e: MatrixEvent) => boolean): number | undefined {
    // Asking the library about each message would search the whole chat every time.
    const upTo = room.getEventReadUpTo(me);
    const events = room.getLiveTimeline().getEvents();
    const read = events.findLastIndex((e) => e.getId() === upTo);
    return read < 0 ? undefined : events.slice(read + 1).filter((e) => settled(e) && e.getSender() !== me).length;
}

/** How many messages of others the person hasn't read. */
export function unreadIn(
    room: Room,
    latest: Latest | undefined,
    me: string,
    settled: (e: MatrixEvent) => boolean,
): number {
    if (latest?.mine) return 0;
    const count = room.getUnreadNotificationCount(NotificationCountType.Total);
    // The server doesn't count muted chats, so count those here from the read receipt.
    if (count || !latest || room.hasUserReadEvent(me, latest.id)) return count;
    if (rooms.roomData(room, "m.fully_read").event_id === latest.id) return 0;
    return sinceReceipt(room, me, settled) ?? 0;
}

/** The newest message of every chat. What was saved stands in until the server sends something newer. */
export class LatestMessages {
    private readonly known: Map<string, Latest>;

    constructor(
        saved: Record<string, Latest>,
        private readonly settled: (e: MatrixEvent) => boolean,
    ) {
        this.known = new Map(Object.entries(saved));
    }

    /** The newest message known in a chat. */
    get(chatId: string): Latest | undefined {
        return this.known.get(chatId);
    }

    /** Drops what is known about a chat. */
    forget(chatId: string): void {
        this.known.delete(chatId);
    }

    /** The newest message of every chat, in the form that is saved. */
    saved(): Record<string, Latest> {
        return Object.fromEntries(this.known);
    }

    /** Finds the newest message in a chat now, and keeps what the list shows of it. */
    read(room: Room, me: string, group: boolean, lookups: Lookups): Latest | undefined {
        const { roomId } = room;
        this.dropDeleted(room, lookups);
        this.dropExpired(roomId);
        const known = this.known.get(roomId);
        const events = room.getLiveTimeline().getEvents().filter(this.settled);
        const event = newestOf(events, lookups.newest.get(roomId), known);
        const id = event?.getId();
        if (!event || !id) return known && this.follow(room, known, me);
        const order = rooms.orderOf(event);
        const message = toMessage(room, event, me, true);
        const place = { id, ...(order === undefined ? {} : { order }) };
        const seen = message.mine ? readersOf(room, place, me) : [];
        const progress = progressOf({ ...message, seen });
        // A sender's slow clock must not send the chat back down the list.
        const before = known && known.id !== id && events.some((e) => e.getId() === known.id) ? known.at : 0;
        this.known.set(roomId, {
            ...place,
            at: Math.max(moment(event.getTs()), before, known?.id === id ? known.at : 0),
            mine: event.getSender() === me,
            preview: previewOf(message, group),
            progress: (events.includes(event) ? progress : furthest(progress, known?.progress)) ?? null,
            done: message.body.kind !== "locked" && (!group || !!room.getMember(message.senderId)),
            ...(message.disappears ? { until: message.disappears.at ?? null } : {}),
        });
        return this.known.get(roomId);
    }

    /** Keeps up with how far a message came that isn't loaded, from what is. */
    private follow(room: Room, known: Latest, me: string): Latest {
        if (!known.mine || known.progress === null) return known;
        const { delivery } = deliveryIn(room, known.id);
        const seen = readersOf(room, known, me);
        // Of one saved without this, only that it was read is certain.
        if (!known.progress && !seen.length && !isBad(delivery)) return known;
        const before = known.progress ?? { id: known.id, delivery: "delivered" };
        const now = isBad(delivery) ? undefined : { id: known.id, delivery: delivery ?? "accepted", seen };
        const next = { ...known, progress: furthest(now, before) ?? null };
        this.known.set(room.roomId, next);
        return next;
    }

    /** Replaces the words of a message that has disappeared. */
    private dropExpired(roomId: string): void {
        const known = this.known.get(roomId);
        if (known?.until && known.until <= Date.now() && known.preview !== EXPIRED) {
            this.known.set(roomId, { ...known, preview: EXPIRED, progress: null, done: false });
        }
    }

    /**
     * A copy of a message must go with it, even when only the copy is left. The server still returns a deleted message
     * as the newest one, so what a lookup found is emptied here, and never asked for a second time.
     */
    private dropDeleted(room: Room, lookups: Lookups): void {
        const { roomId } = room;
        const gone = removalsIn(room);
        const found = lookups.newest.get(roomId);
        const removal = gone.get(found?.getId() ?? "");
        if (removal && !found?.isRedacted()) found?.makeRedacted(removal, room);
        const known = this.known.get(roomId);
        if (!known || !gone.has(known.id) || known.preview === DELETED) return;
        const copy: Latest = { ...known, preview: DELETED, progress: null, done: false };
        delete copy.until;
        this.known.set(roomId, copy);
        if (found?.getId() !== known.id) lookups.again(roomId);
    }
}

/** The steps after Beeper has a message, in order. */
const STEPS = ["accepted", "sent", "delivered"] as const;

/**
 * How far a message came that isn't loaded, from what is known now and what was known before. Its reports and receipts
 * may not be loaded either, so it never goes back. Nothing now means that it went wrong or is gone.
 */
function furthest(now: Progress | undefined, before: Progress | null | undefined): Progress | undefined {
    if (!now || before?.id !== now.id) return now;
    const seen = [...new Set([...(before.seen ?? []), ...(now.seen ?? [])])];
    const delivery = STEPS.findLast((s) => s === now.delivery || s === before.delivery) ?? before.delivery;
    return { id: now.id, delivery, ...(seen.length ? { seen } : {}) };
}

/** The server's order decides, not the clocks. A lookup's or a saved message only wins when it isn't loaded. */
function newestOf(events: MatrixEvent[], found: MatrixEvent | undefined, known: Latest | undefined) {
    const live = events.at(-1);
    const loaded = (id: string | undefined) => events.some((e) => e.getId() === id);
    const best = live && found && !loaded(found.getId()) && found.getTs() > live.getTs() ? found : (live ?? found);
    return best && known && !loaded(known.id) && best.getId() !== known.id && best.getTs() < known.at
        ? undefined
        : best;
}

/** Looks at a chat again once a message in it disappears. */
export class Expiry {
    private readonly due = new Map<string, { at: number; timer: ReturnType<typeof setTimeout> }>();

    constructor(private readonly touch: (chatId: string) => void) {}

    /** Plans a look at a chat for when the first of these messages disappears. */
    watch(chatId: string, ends: (number | null | undefined)[]): void {
        const now = Date.now();
        const at = Math.min(...ends.map((e) => (e && e > now ? e : Infinity)));
        const set = this.due.get(chatId);
        if (at === Infinity || (set && set.at <= at)) return;
        clearTimeout(set?.timer);
        const ring = () => {
            this.due.delete(chatId);
            this.touch(chatId);
        };
        this.due.set(chatId, { at, timer: setTimeout(ring, Math.min(LONGEST_WAIT, at - now)) });
    }
}

/**
 * Unlocks the newest of these messages, up to `most`, because the library leaves most loaded ones locked. Older ones
 * follow when these make the page change.
 */
export function unlock(client: MatrixClient, events: MatrixEvent[], most: number): void {
    for (const e of events.filter((x) => x.shouldAttemptDecryption()).slice(-most)) {
        void client.decryptEventIfNeeded(e).catch(() => undefined);
    }
}
