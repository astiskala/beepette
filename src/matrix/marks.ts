/** @file What the person set in Beeper beside the chats themselves: labels and reminders. This only reads them. */

import * as sdk from "matrix-js-sdk";
import type { MatrixClient, MatrixEvent, Room } from "matrix-js-sdk";
import { labelIn, mergedMembers, obj, reminderIn, str } from "../beeper/formats.ts";
import type { Label, Reminder } from "../domain/types.ts";
import { loadOlder } from "./history.ts";
import { createdAt, stateOf } from "./rooms.ts";

/**
 * How many pages one round reads. Enough for hundreds of reminders. Dismissed ones are only gaps, but they take up room
 * in a page.
 */
const PAGES = 5;
/** How many events to ask for at a time. */
const PAGE = 100;

/** The event that made a room. */
const createOf = (room: Room) => stateOf(room, "m.room.create")[0];

/** Someone else can invite the person to a room that looks like one of Beeper's own. */
const isOwn = (room: Room): boolean =>
    room.getMyMembership() === "join" && createOf(room)?.getSender() === room.myUserId;

/** The label that a room stands for, if it is one. */
const labelOf = (room: Room) =>
    labelIn(obj(createOf(room)?.getContent()), obj(stateOf(room, "com.beeper.label.color")[0]?.getContent()));

/** The labels the person made in Beeper, oldest first. Only their chats can be changed here. */
function labelsOf(client: MatrixClient): Label[] {
    return client
        .getRooms()
        .filter((r) => isOwn(r) && labelOf(r))
        .toSorted((a, b) => createdAt(a) - createdAt(b) || a.roomId.localeCompare(b.roomId))
        .map((r) => ({
            id: r.roomId,
            name: str(stateOf(r, "m.room.name")[0]?.getContent().name) ?? "Label",
            ...labelOf(r),
            chatIds: mergedMembers(
                stateOf(r, "m.space.child").map((e) => ({ id: e.getStateKey() ?? "", content: obj(e.getContent()) })),
            ),
        }));
}

/** Where older events continue. Null when there are none. */
const tokenOf = (room: Room): string | null => room.getLiveTimeline().getPaginationToken(sdk.EventTimeline.BACKWARDS);

/** The reminders the person set in Beeper, which keeps them as locked messages in a room of their own. */
export class Reminders {
    private loading: Promise<void> | undefined;
    private readonly tried = new Set<string>();

    constructor(
        private readonly client: MatrixClient,
        private readonly changed: (roomId: string) => void,
    ) {
        client.on(sdk.RoomEvent.TimelineReset, (room) => {
            if (room && this.rooms().includes(room)) this.load();
        });
        client.on(sdk.ClientEvent.Sync, (now, before) => {
            if (now === sdk.SyncState.Syncing && before !== now) this.load();
        });
        this.load();
    }

    /** The rooms where Beeper keeps the person's reminders. */
    private rooms(): Room[] {
        // Beeper's server makes this room, so who made it says nothing. Who sent each reminder does.
        const isKept = (r: Room) => obj(createOf(r)?.getContent()).type === "com.beeper.reminders";
        return this.client.getRooms().filter((r) => r.getMyMembership() === "join" && isKept(r));
    }

    /** Every reminder that is loaded, with the newest one for each message. */
    read(): Reminder[] {
        const found = new Map<string, Reminder>();
        for (const room of this.rooms()) {
            for (const e of room.getLiveTimeline().getEvents()) {
                const reminder = this.reminderOf(e, room.myUserId);
                if (reminder) found.set(reminder.messageId, reminder);
            }
        }
        return [...found.values()];
    }

    /** Reads a reminder from an event. Only the person's own ones count. */
    private reminderOf(e: MatrixEvent, me: string): Reminder | undefined {
        if (e.getSender() !== me || e.isRedacted()) return undefined;
        if (e.shouldAttemptDecryption()) void this.client.decryptEventIfNeeded(e).catch(() => undefined);
        return e.getType() === "com.beeper.message_reminder" ? reminderIn(obj(e.getContent())) : undefined;
    }

    /** Whether some older ones couldn't be read, or there are more than one round reads. */
    missing(): boolean {
        return this.rooms().some((r) => tokenOf(r) !== null && this.tried.has(r.roomId));
    }

    /** The first sync holds only the last few. Every new connection carries on where the last round stopped. */
    private load(): void {
        this.loading ??= Promise.all(this.rooms().map((r) => this.fetch(r)))
            .then(() => undefined)
            .finally(() => (this.loading = undefined));
    }

    /** Loads older reminders from a room, a limited number of pages at a time. */
    private async fetch(room: Room): Promise<void> {
        for (let page = 0; page < PAGES; page++) {
            const token = tokenOf(room);
            if (token === null) break;
            await loadOlder(this.client, room, PAGE).catch(() => undefined);
            // Nothing is gained by asking for the same page again now.
            if (tokenOf(room) === token) break;
        }
        this.tried.add(room.roomId);
        this.changed(room.roomId);
    }
}

/** The labels and reminders as the list needs them. There are no reminders before they are read for the first time. */
export const marksOf = (client: MatrixClient, reminders: Reminders | undefined) => ({
    labels: labelsOf(client),
    reminders: reminders?.read() ?? [],
    remindersMissing: reminders?.missing() ?? false,
});
