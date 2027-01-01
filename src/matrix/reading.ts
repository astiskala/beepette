/** @file Puts together what the list shows of one chat, from its room and from what this browser still holds. */

import * as sdk from "matrix-js-sdk";
import type { MatrixClient, MatrixEvent, Room } from "matrix-js-sdk";
import { isArchived, isMuted, num, routeOf, type BridgeRecord } from "../beeper/formats.ts";
import type { Outbox } from "../domain/outbox.ts";
import type { Chat } from "../domain/types.ts";
import { unreadIn, type Expiry, type LatestMessages } from "./latest.ts";
import type { Lookups } from "./lookups.ts";
import { headline } from "./messages.ts";
import type { Overlays } from "./overlays.ts";
import { stuckPreview } from "./queue.ts";
import * as rooms from "./rooms.ts";
import type { Latest } from "./saved.ts";
import type { NewestEvent } from "./writer.ts";

/** One chat as it was last drawn. */
export interface Known {
    chat: Chat;
    bridges: BridgeRecord[];
    place: rooms.Place | undefined;
    newest: NewestEvent | undefined;
}

/** What a chat is put together from, besides its room. */
interface Parts {
    latest: LatestMessages;
    lookups: Lookups;
    expiry: Expiry;
    overlays: Overlays;
    outbox: Outbox;
    /** Leaves out the library's own copies of messages the outbox is still showing. */
    settled: (e: MatrixEvent) => boolean;
}

/** Turns a room into the chat that the list shows. */
export class ChatReader {
    constructor(private readonly parts: Parts) {}

    /** Reads everything the list shows of one chat from its room. */
    read(client: MatrixClient, room: Room, muted: boolean, pins: Map<string, number>): Known {
        const me = client.getSafeUserId();
        const id = room.roomId;
        const bridges = rooms.bridgesOf(room);
        const bots = bridges.flatMap((b) => b.bot ?? []);
        const others = room.getJoinedMemberCount() - 1 - (bots.length ? 1 : 0);
        const group = bridges[0]?.group ?? others > 1;
        const latest = this.parts.latest.read(room, me, group, this.parts.lookups);
        const snoozed = rooms.snoozeOf(room);
        this.parts.expiry.watch(id, [latest?.until, snoozed.snoozedUntil]);
        const marked = rooms.markedUnread(room);
        const unread = unreadIn(room, latest, me, this.parts.settled);
        const favourite = room.tags["m.favourite"];
        const pin = pins.get(id) ?? (favourite && pins.size + (num(favourite.order) ?? 1));
        const stuck = this.parts.outbox.in(id).find((q) => q.state === "failed" || q.state === "unknown");
        const aside = rooms.asideOf(client, bridges[0], group);
        const name = rooms.nameOf(room);
        const participants = rooms.participantsOf(room, me, bots);
        const picture = rooms.pictureOf(room, name, group, participants);
        const newest = this.parts.lookups.newest.get(id);
        const { progress, ...head } = headline(room, me, latest, newest, this.parts.lookups.isEmpty(id));
        const chat: Chat = {
            id,
            name,
            ...(picture ? { picture } : {}),
            group,
            route: routeOf(bridges),
            participants,
            capabilities: rooms.capabilitiesOf(room),
            ...(pin === undefined ? {} : { pinOrder: pin }),
            archived: isArchived(rooms.roomData(room, "com.beeper.inbox.done"), latest, unread > 0, marked),
            lowPriority: "m.lowpriority" in room.tags,
            ...(aside ? { aside } : {}),
            muted: muted || isMuted(rooms.roomData(room, "com.beeper.mute")),
            ...snoozed,
            ...rooms.aboutOf(room),
            unread,
            markedUnread: marked.unread,
            mentions: unread ? room.getUnreadNotificationCount(sdk.NotificationCountType.Highlight) : 0,
            ...head,
            ...(stuck ? { preview: stuckPreview(stuck) } : progress && { progress }),
        };
        return {
            bridges,
            place: rooms.placeOf(room),
            newest: this.newestEvent(room, latest),
            chat: this.parts.overlays.apply(chat, this.parts.latest.get(id)?.id),
        };
    }

    /** What the person has seen up to, and the server's position for it. */
    private newestEvent(room: Room, latest: Latest | undefined): NewestEvent | undefined {
        const events = room.getLiveTimeline().getEvents();
        const last = events.findLast((e) => e.status === null || e.status === sdk.EventStatus.SENT);
        const id = last && (!latest || last.getTs() >= latest.at) ? last.getId() : latest?.id;
        const orders = events.flatMap((e) => rooms.orderOf(e) ?? []).concat(latest?.order ?? []);
        return id === undefined ? undefined : { id, ...(orders.length ? { order: Math.max(...orders) } : {}) };
    }
}
