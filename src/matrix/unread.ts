/** @file Which messages are known to be unread. Goes by the server's order and never by clocks. */

import * as sdk from "matrix-js-sdk";
import type { MatrixClient, MatrixEvent, Room } from "matrix-js-sdk";
import { str } from "../beeper/formats.ts";
import { roomData } from "./rooms.ts";

/** How many events before the loaded ones to remember in each chat. */
const MOST = 500;

/** One event, as far as it matters here. */
interface Place {
    id: string;
    /** The person did this, so they have seen what was there before. */
    mine: boolean;
}

/** What to remember of an event. */
const placeOf = (e: MatrixEvent, me: string): Place => ({
    id: e.getId() ?? "",
    mine: e.getSender() === me,
});

/** The events the person has read up to, as the server and this browser know them. They may not be loaded. */
function readIn(room: Room): Set<string> {
    const { Read, ReadPrivate } = sdk.ReceiptType;
    const receipts = [Read, ReadPrivate].flatMap((type) => [
        room.getReadReceiptForUserId(room.myUserId, false, type)?.eventId,
        room.getReadReceiptForUserId(room.myUserId, true, type)?.eventId,
    ]);
    return new Set([...receipts, str(roomData(room, "m.fully_read").event_id)].filter((id) => id !== undefined));
}

/** Tells which messages are unread, also among older ones that were read for search but aren't loaded in their chat. */
export class UnreadMessages {
    /** The events that come right before the loaded ones, newest first, and where still older ones go on. */
    private readonly older = new Map<string, { places: Place[]; end: string | undefined }>();

    /** Notes a page of older events, newest first, if it follows on from the loaded ones or from the page before. */
    passed(room: Room, events: MatrixEvent[], { from, end }: { from: string; end?: string }): void {
        const known = this.older.get(room.roomId);
        const follows = known?.end === from;
        if (!follows && room.getLiveTimeline().getPaginationToken(sdk.EventTimeline.BACKWARDS) !== from) return;
        const before = follows ? known.places : [];
        if (before.length >= MOST) return;
        const places = [...before, ...events.map((e) => placeOf(e, room.myUserId))];
        this.older.set(room.roomId, { places, end });
    }

    /** Drops the older events of a chat, after the server skipped messages or the person left. */
    forget(chatId: string): void {
        this.older.delete(chatId);
    }

    /** The events that are surely unread in each of these chats. */
    of(client: MatrixClient, chatIds: string[]): Record<string, string[]> {
        const rooms = chatIds.flatMap((id) => client.getRoom(id) ?? []);
        return Object.fromEntries(rooms.map((r) => [r.roomId, this.in(r)]));
    }

    /**
     * The events in a chat that are surely unread. Those after the read position, if that is known here. Otherwise as
     * many of the newest as the server counts: it may leave some kinds out, so there can be more, but never fewer.
     */
    in(room: Room): string[] {
        const sent = room
            .getLiveTimeline()
            .getEvents()
            .filter((e) => e.status === null);
        const loaded = sent.map((e) => placeOf(e, room.myUserId)).toReversed();
        const here = new Set(loaded.map((p) => p.id));
        const older = this.older.get(room.roomId)?.places.filter((p) => !here.has(p.id)) ?? [];
        const places = [...loaded, ...older];
        const read = readIn(room);
        const seen = places.findIndex((p) => p.mine || read.has(p.id));
        const count = room.getUnreadNotificationCount(sdk.NotificationCountType.Total);
        return places.slice(0, seen < 0 ? count : seen).map((p) => p.id);
    }
}
