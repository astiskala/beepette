/**
 * @file Feeds the search index: passes on messages as they are read and unlocked, and reads older ones for it. The
 * index itself is in messageIndex.ts, usually in a worker.
 */

import * as sdk from "matrix-js-sdk";
import type { MatrixClient, MatrixEvent, Room } from "matrix-js-sdk";
import { obj, str } from "../beeper/formats.ts";
import { searchable } from "../domain/preview.ts";
import { disappears, editIn, isLocked, isMessage, isUnreadable, toMessage } from "./messages.ts";
import { noChange, type Change, type Depth, type Results, type SearchDesk } from "./messageIndex.ts";

/** How many older messages to ask for at a time. */
const PAGE = 50;
/** How many messages to unlock at a time. */
const AT_ONCE = 50;
/** How long reading loaded messages may hold up the page at a time, in milliseconds. */
const SLICE = 8;

/** How far back a search went in the chats it covered. */
export interface Reach {
    /** Everything the chats hold since then can be found. Missing when that isn't known. */
    since?: number;
    /** Everything they ever held can be found. */
    whole: boolean;
    /** How many of their messages were found but can't be read yet. */
    locked?: number;
}

/** What to keep in mind about an event that was read. It is read again when any of it changes. */
const stateOf = (e: MatrixEvent) =>
    [e.getId(), e.status, e.getType(), e.isRedacted(), e.isDecryptionFailure(), e.replacingEvent()?.getId()].join(" ");

/** Whether a message may be kept for now. Without a known end it might stay here after the network deleted it. */
const lasts = (e: MatrixEvent): boolean => {
    const end = disappears(e);
    return !end || (end.at !== undefined && end.at > Date.now());
};

/** Hands messages to search as they are unlocked, and reads older ones for it. */
export class Indexer {
    private readonly depth = new Map<string, Depth>();
    private readonly locked = new Map<string, Set<string>>();
    private readonly restarted = new Set<string>();
    /** Deleted while this page was open. The key of one that was locked can still arrive. */
    private readonly gone = new Set<string>();
    private readonly seen = new WeakMap<MatrixEvent, string>();
    private readonly queue = new Set<string>();
    private working = false;
    private next = noChange();
    private sending = false;
    private filling = false;

    constructor(
        private readonly desk: SearchDesk,
        private readonly client: MatrixClient,
    ) {}

    /**
     * Opens the saved index, and learns from it how far back each chat was read. A chat that started afresh meanwhile
     * keeps what is known since.
     */
    async start(): Promise<void> {
        for (const [id, saved] of Object.entries(await this.desk.open()))
            if (!this.restarted.has(id)) {
                for (const e of saved.locked ?? []) this.lockedIn(id).add(e);
                this.note(id, saved.from, saved.at, saved.pages);
            }
    }

    /** Reads a chat's loaded messages soon, without holding up the page. */
    read(chatId: string): void {
        this.queue.add(chatId);
        if (this.working) return;
        this.working = true;
        setTimeout(() => this.work());
    }

    /** Reads chats that changed for a short while, and goes on later so that the page stays quick. */
    private work(): void {
        const end = performance.now() + SLICE;
        for (const id of this.queue) {
            this.queue.delete(id);
            const room = this.client.getRoom(id);
            if (room) this.readRoom(room);
            if (performance.now() > end) break;
        }
        this.working = this.queue.size > 0;
        if (this.working) setTimeout(() => this.work());
    }

    /** Reads the loaded messages of a chat. */
    private readRoom(room: Room): void {
        const timeline = room.getLiveTimeline();
        const events = timeline.getEvents();
        for (const e of events) this.take(room, e);
        const [first] = events;
        if (first) this.note(room.roomId, timeline.getPaginationToken(sdk.EventTimeline.BACKWARDS), first.getTs());
    }

    /** Remembers how far back a chat was read. Never goes back to a shorter reach. */
    private note(id: string, from: string | null, at: number, pages = 0): void {
        const old = this.depth.get(id);
        if (old && (old.from === null || (from !== null && old.at <= at))) return;
        this.setDepth(id, { from, at, pages: Math.max(pages, old?.pages ?? 0) });
    }

    /** The messages of a chat that can't be decrypted yet. */
    private lockedIn(id: string): Set<string> {
        const known = this.locked.get(id) ?? new Set();
        this.locked.set(id, known);
        return known;
    }

    /** Remembers whether a message can be decrypted, and saves that with the chat's reach. */
    private setLocked(chatId: string, id: string, locked: boolean): void {
        const known = this.lockedIn(chatId);
        if (known.has(id) === locked) return;
        if (locked) known.add(id);
        else known.delete(id);
        const depth = this.depth.get(chatId);
        if (depth) this.setDepth(chatId, depth);
    }

    /** Saves how far back a chat was read, along with its unreadable messages. Null forgets it. */
    private setDepth(id: string, given: Depth | null): void {
        const locked = [...(this.locked.get(id) ?? [])];
        const depth = given && {
            from: given.from,
            at: given.at,
            pages: given.pages,
            ...(locked.length ? { locked } : {}),
        };
        if (depth) this.depth.set(id, depth);
        else this.depth.delete(id);
        this.change((c) => (c.depth[id] = depth));
    }

    /** Looks at one event, and adds, changes or removes what the index holds of it. */
    private take(room: Room, e: MatrixEvent): void {
        const state = stateOf(e);
        if (this.seen.get(e) === state) return;
        this.seen.set(e, state);
        const chatId = room.roomId;
        const id = e.getId() ?? "";
        if (e.getType() === "m.room.redaction") {
            const gone = str(e.event.redacts) ?? str(obj(e.getContent()).redacts);
            if (!gone) return;
            this.gone.add(`${chatId} ${gone}`);
            this.drop(chatId, gone);
            return;
        }
        this.setLocked(chatId, id, isUnreadable(e));
        if (e.status !== null || this.gone.has(`${chatId} ${id}`)) return;
        const edit = editIn(e);
        if (edit) {
            if (!this.mayKeep(room, edit.of, e)) return;
            const by = e.getSender() ?? "";
            this.change((c) => c.edit.push({ chatId, id: edit.of, by, text: edit.text, at: e.getTs(), edit: id }));
            return;
        }
        if (!isMessage(e)) return;
        if (e.isRedacted() || !lasts(e)) {
            this.gone.add(`${chatId} ${id}`);
            this.drop(chatId, id);
            return;
        }
        this.index(room, e);
    }

    /** An edit waits for its message, so its words may only be kept if they are sure to go with it. */
    private mayKeep(room: Room, of: string, edit: MatrixEvent): boolean {
        if (this.gone.has(`${room.roomId} ${of}`)) return false;
        const target = room.findEventById(of);
        return target && !isLocked(target) ? !target.isRedacted() && lasts(target) : !disappears(edit);
    }

    /** Adds a message's words to the index. */
    private index(room: Room, e: MatrixEvent): void {
        const m = toMessage(room, e, this.client.getSafeUserId(), true);
        const text = searchable(m.body);
        const until = m.disappears?.at;
        if (text === undefined) return;
        const version = m.edited && e.replacingEvent();
        const entry = {
            chatId: m.chatId,
            id: m.id,
            at: m.at,
            sender: m.senderName,
            by: m.senderId,
            text,
            ...(until === undefined ? {} : { until }),
            ...(version ? { edit: { id: version.getId() ?? "", at: version.getTs() } } : {}),
        };
        this.change((c) => c.put.push(entry));
    }

    /** Takes a message out of the index, together with changes to it that weren't sent yet. */
    private drop(chatId: string, id: string): void {
        this.setLocked(chatId, id, false);
        this.change((c) => {
            c.put = c.put.filter((e) => e.chatId !== chatId || e.id !== id);
            c.edit = c.edit.filter((e) => e.chatId !== chatId || (e.edit !== id && e.id !== id));
            c.remove.push({ chatId, id });
        });
    }

    /** Collects what happens in one go into one message to the worker. */
    private change(add: (c: Change) => void): void {
        add(this.next);
        if (this.sending) return;
        this.sending = true;
        queueMicrotask(() => {
            this.sending = false;
            const change = this.next;
            this.next = noChange();
            this.desk.change(change);
        });
    }

    /** The server skipped messages, so nothing older follows on from what is loaded now. */
    reset(chatId: string): void {
        this.restarted.add(chatId);
        this.locked.delete(chatId);
        this.setDepth(chatId, null);
    }

    /** Drops everything the index holds of a chat, for example after leaving it. */
    forget(chatId: string): void {
        if (!this.depth.has(chatId)) return;
        this.reset(chatId);
        this.change((c) => c.forget.push(chatId));
    }

    /** Searches the index, and says how much of the chats it covers. */
    async find(query: string, chatIds?: string[]): Promise<Results & Reach> {
        const found = await this.desk.find(query, chatIds);
        const depths = (chatIds ?? []).map((id) => this.depth.get(id));
        const whole = depths.length > 0 && depths.every((d) => d?.from === null);
        const locked = (chatIds ?? []).reduce((n, id) => n + (this.locked.get(id)?.size ?? 0), 0);
        if (whole || !depths.length || depths.some((d) => !d)) return { ...found, whole, locked };
        return {
            ...found,
            whole,
            locked,
            since: Math.max(...depths.flatMap((d) => (typeof d?.from === "string" ? d.at : []))),
        };
    }

    /** Whether a chat has older messages that weren't read yet. */
    private readonly hasOlder = (id: string) => typeof this.depth.get(id)?.from === "string";

    /** Reads older messages in these chats, and says whether there are more to read. */
    async further(chatIds: string[], pages: number): Promise<boolean> {
        try {
            for (const id of chatIds) await this.unlock(id);
            for (let i = 0; i < pages; i++) for (const id of chatIds) await this.readPage(id);
        } catch {
            throw new Error("Couldn't get older messages. Try again.");
        }
        // Not left to the next save, or closing the page soon would throw it away.
        await this.desk.flush().catch(() => undefined);
        return chatIds.some(this.hasOlder);
    }

    /** The SDK leaves loaded messages locked until someone looks at them. */
    private async unlock(chatId: string): Promise<void> {
        const room = this.client.getRoom(chatId);
        if (!room) return;
        const events = room
            .getLiveTimeline()
            .getEvents()
            .filter((e) => e.shouldAttemptDecryption() || e.isBeingDecrypted());
        // A few at a time, so that a long chat doesn't hold up the page.
        for (let i = 0; i < events.length; i += AT_ONCE)
            await Promise.allSettled(events.slice(i, i + AT_ONCE).map((e) => this.client.decryptEventIfNeeded(e)));
        this.readRoom(room);
    }

    /** Unlocks what is loaded in each chat, and reads one page in those that have had none, one after another. */
    async fill(chatIds: string[]): Promise<void> {
        if (this.filling) return;
        this.filling = true;
        // How far each chat reaches is known once its loaded messages were read.
        while (this.working) await new Promise((r) => setTimeout(r, 50));
        try {
            for (const id of chatIds) {
                await this.unlock(id);
                if (this.depth.get(id)?.pages === 0) await this.readPage(id);
            }
        } catch {
            // The rest follows after the next start, or when the person asks for it.
        } finally {
            this.filling = false;
        }
    }

    /** Reads the next page of older messages in a chat, and adds them to the index. */
    private async readPage(chatId: string): Promise<void> {
        const depth = this.depth.get(chatId);
        const room = this.client.getRoom(chatId);
        if (!room || typeof depth?.from !== "string") return;
        const page = await this.client.createMessagesRequest(chatId, depth.from, PAGE, sdk.Direction.Backward);
        const map = this.client.getEventMapper();
        const events = page.chunk.map((raw) => map({ ...raw, room_id: chatId }));
        await Promise.all(events.map((e) => this.client.decryptEventIfNeeded(e)));
        for (const e of events) {
            this.take(room, e);
            // Its key can still arrive, from the backup or another device.
            if (e.isDecryptionFailure()) e.on(sdk.MatrixEventEvent.Decrypted, () => this.take(room, e));
        }
        if (this.depth.get(chatId)?.from !== depth.from) return;
        this.setDepth(chatId, {
            from: page.end ?? null,
            at: events.at(-1)?.getTs() ?? depth.at,
            pages: depth.pages + 1,
        });
    }
}
