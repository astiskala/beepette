import * as sdk from "matrix-js-sdk";
import type { MatrixClient, MatrixEvent, Room } from "matrix-js-sdk";
import type { Queued } from "../domain/outbox.ts";
import { keepSame } from "../domain/same.ts";
import type { Message } from "../domain/types.ts";
import type { MessagePage } from "../source/source.ts";
import { withChanges } from "./changes.ts";
import { loadOlder } from "./history.ts";
import { deletedIn, sinceReceipt, unlock } from "./latest.ts";
import { typingIn, withReaders } from "./others.ts";
import { withQueued } from "./queue.ts";

/** How many messages to load, and to unlock, at a time. */
const PAGE = 40;
const WAITING: MessagePage = { messages: [], hasOlder: false, loading: true };
const EMPTY: MessagePage = { messages: [], hasOlder: false, loading: false };

/** What the pages need from the source. */
interface Host {
    /** The client, once there is one. */
    client(): MatrixClient | undefined;
    /** Whether a chat is a group. */
    isGroup(chatId: string): boolean;
    /** Leaves out the library's own copies of messages the outbox is still showing. */
    settled: (e: MatrixEvent) => boolean;
    /** The messages that still wait to be sent. */
    waiting(chatId: string): readonly Queued[];
    /** Looks at the chat again when the first of these moments comes. */
    watch(chatId: string, ends: (number | null | undefined)[]): void;
    /** Works the chat out again. */
    touch(chatId: string): void;
    /** Tells the page that something changed. */
    emit(): void;
}

/** The messages of the chats that are open. Each page is kept until something in its chat changes. */
export class Pages {
    private readonly pages = new Map<string, MessagePage>();
    /** What a dropped page showed. */
    private readonly before = new Map<string, Message[]>();
    private readonly loading = new Set<string>();
    private readonly failed = new Set<string>();
    private readonly members = new Set<string>();

    constructor(private readonly host: Host) {}

    /** The loaded messages of a chat, with those that still wait to be sent at the end. */
    get(id: string): MessagePage {
        const client = this.host.client();
        const room = client?.getRoom(id);
        if (!client || !room) return client ? EMPTY : WAITING;
        let page = this.pages.get(id);
        if (!page) {
            const me = client.getSafeUserId();
            const all = room.getLiveTimeline().getEvents();
            unlock(client, all, PAGE);
            const read = withChanges(room, all, me, this.host.isGroup(id), this.host.settled);
            const events = withReaders(room, read, me);
            const messages = keepSame(this.before.get(id) ?? [], withQueued(events, this.host.waiting(id), me));
            this.before.delete(id);
            this.host.watch(
                id,
                messages.map((m) => m.disappears?.at),
            );
            const gone = [...deletedIn(room)];
            const typing = typingIn(room, me);
            const hasOlder = !!room.getLiveTimeline().getPaginationToken(sdk.EventTimeline.BACKWARDS);
            const unread = sinceReceipt(room, me, this.host.settled);
            page = {
                messages,
                ...(unread ? { unread } : {}),
                hasOlder,
                loading: this.loading.has(id),
                ...(this.failed.has(id) ? { failed: true } : {}),
                ...(gone.length ? { gone } : {}),
                ...(typing.length ? { typing } : {}),
            };
            this.pages.set(id, page);
            this.loadMembers(room);
        }
        return page;
    }

    /** Loads the members of a chat once. Names come from the member list, which the first sync leaves out. */
    private loadMembers(room: Room): void {
        if (this.members.has(room.roomId)) return;
        this.members.add(room.roomId);
        void room.loadMembersIfNeeded().then(
            (fetched) => fetched && this.host.touch(room.roomId),
            () => this.members.delete(room.roomId),
        );
    }

    /** Forgets a page, because something in its chat changed. It is made again when it is next shown. */
    drop(id: string): void {
        const page = this.pages.get(id);
        if (page) this.before.set(id, page.messages);
        this.pages.delete(id);
    }

    /** Loads the next page of older messages, unless one is on its way. */
    async loadOlder(id: string): Promise<void> {
        const client = this.host.client();
        const room = client?.getRoom(id);
        if (!client || !room || this.loading.has(id)) return;
        this.loading.add(id);
        this.failed.delete(id);
        this.drop(id);
        this.host.emit();
        try {
            await loadOlder(client, room, PAGE);
        } catch {
            this.failed.add(id);
        }
        this.loading.delete(id);
        this.host.touch(id);
    }
}
