/** @file The person's bookmarks: where they are saved, and what makes one go. */

import { KnownMembership, MatrixEventEvent, RoomEvent, type MatrixClient, type Room } from "matrix-js-sdk";
import { markKey, type Bookmark } from "../domain/bookmarks.ts";
import type { BookmarkList } from "../source/source.ts";
import { deletedIn } from "./latest.ts";
import { disappears } from "./messages.ts";

/** Where bookmarks are saved. */
export interface BookmarkStore {
    /** What was saved. Undefined if nothing was. */
    read(): Promise<Bookmark[] | undefined>;
    /** Replaces what was saved. */
    write(list: Bookmark[]): Promise<void>;
}

/** Without storage they last as long as the page. */
const NOT_SAVED: BookmarkStore = { read: () => Promise.resolve(undefined), write: () => Promise.resolve() };

/** The person's bookmarks, kept encrypted in this browser. Nothing about them is sent anywhere. */
export class Bookmarks implements BookmarkList {
    /** Missing until they were read. */
    list: Bookmark[] | undefined;
    private client: MatrixClient | undefined;
    private onChange: (() => void) | undefined;
    private reading: Promise<void> | undefined;
    private saving: Promise<void> = Promise.resolve();

    constructor(private readonly store: BookmarkStore = NOT_SAVED) {}

    /** Shows what was saved, and from then on lets go of the bookmarks that can't stay. */
    attach(client: MatrixClient, onChange: () => void): void {
        this.client = client;
        this.onChange = onChange;
        const check = (_: unknown, room: Room | undefined) => room && this.check(room);
        client.on(RoomEvent.Timeline, check);
        client.on(RoomEvent.Redaction, check);
        client.on(MatrixEventEvent.Decrypted, (e) => {
            const room = client.getRoom(e.getRoomId());
            if (room) this.check(room);
        });
        client.on(RoomEvent.MyMembership, (room) => this.check(room));
        // If they can't be read, the first change of one says so.
        void this.open().catch(() => undefined);
    }

    /** The bookmarks as they are now, once they were read. After a failure it can be tried again. */
    async open(): Promise<Bookmark[]> {
        await (this.reading ??= this.store.read().then(
            (saved) => {
                this.list ??= saved ?? [];
                // What was deleted while Beepette was closed may have arrived before the list did.
                for (const id of new Set(this.list.map((b) => b.chatId))) {
                    const room = this.client?.getRoom(id);
                    if (room) this.check(room);
                }
                this.onChange?.();
            },
            () => {
                this.reading = undefined;
                throw new Error("Couldn't open your bookmarks. Reload the page.");
            },
        ));
        return this.list ?? [];
    }

    /** Adds or removes one. It shows at once, and is taken back if it can't be saved. */
    async set(mark: Bookmark, on: boolean): Promise<void> {
        // Writing before the saved ones were read would lose them.
        await this.open();
        const before = this.has(mark);
        if (before === on) return;
        this.put(mark, on);
        try {
            await this.save();
        } catch {
            this.put(mark, before);
            throw new Error("Your browser couldn't save it.");
        }
    }

    /** Drops the bookmarks of messages that were deleted or turn out to disappear, and all of a chat that was left. */
    private check(room: Room): void {
        const here = this.list?.filter((b) => b.chatId === room.roomId);
        if (!here?.length) return;
        const left = room.getMyMembership() === (KnownMembership.Leave as string);
        const deleted = deletedIn(room);
        const goes = here.filter(({ id }) => {
            const e = room.findEventById(id);
            return left || deleted.has(id) || (e && (e.isRedacted() || !!disappears(e)));
        });
        for (const mark of goes) this.put(mark, false);
        // If this fails, they are found again the next time the chat is read.
        if (goes.length) void this.save().catch(() => undefined);
    }

    /** Resolves once everything is saved. */
    flush(): Promise<void> {
        return this.saving.catch(() => undefined);
    }

    /** Whether a message has one. */
    private has(mark: Bookmark): boolean {
        return !!this.list?.some((b) => markKey(b) === markKey(mark));
    }

    /** Changes the list, and tells. */
    private put(mark: Bookmark, on: boolean): void {
        const others = (this.list ?? []).filter((b) => markKey(b) !== markKey(mark));
        this.list = on ? [...others, { chatId: mark.chatId, id: mark.id, at: mark.at }] : others;
        this.onChange?.();
    }

    /** Saves the list as it is by then, after any save that is under way. */
    private save(): Promise<void> {
        return (this.saving = this.saving.catch(() => undefined).then(() => this.store.write(this.list ?? [])));
    }
}
