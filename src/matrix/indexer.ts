/**
 * @file Feeds the search index: passes on messages as they are read and unlocked, and reads older ones for it. The
 * index itself is in messageIndex.ts, usually in a worker.
 */

import * as sdk from "matrix-js-sdk";
import type { MatrixClient, MatrixEvent, Room } from "matrix-js-sdk";
import { obj, str } from "../beeper/formats.ts";
import type { ActivityRequest, Collected } from "../domain/activity.ts";
import { entryOf, type Narrow } from "../domain/findable.ts";
import { aboutMe, disappears, editIn, isLocked, isMessage, isUnreadable, toMessage } from "./messages.ts";
import { noChange, type Change, type Depth, type Goal, type Results, type SearchDesk } from "./messageIndex.ts";
import { UnreadMessages } from "./unread.ts";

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

/** Older messages of a chat, and the place in it that they were asked for from. */
type Page = Awaited<ReturnType<MatrixClient["createMessagesRequest"]>> & { from: string };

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
    /** How far back to read the chats that have to be read afresh, for as long as that isn't done. */
    readonly goals = new Map<string, Goal>();
    /** The person cleared the index, and nothing goes in until they want it again. */
    cleared = false;
    private seen = new WeakMap<MatrixEvent, string>();
    private readonly queue = new Set<string>();
    private readonly unread = new UnreadMessages();
    private working = false;
    private next = noChange();
    private sending = false;

    constructor(
        private readonly desk: SearchDesk,
        private readonly client: MatrixClient,
        /** Called after the index was told of something new. */
        private readonly told: () => void = () => undefined,
    ) {}

    /**
     * Opens the saved index, and learns from it how far back each chat was read. A chat that started afresh meanwhile
     * keeps what is known since.
     */
    async start(): Promise<void> {
        const [depths, { cleared }] = await Promise.all([this.desk.open(), this.desk.about()]);
        if (cleared) this.empty();
        for (const [id, { goal }] of Object.entries(depths)) if (goal !== undefined) this.goals.set(id, goal);
        for (const [id, saved] of Object.entries(depths))
            if (!this.restarted.has(id)) {
                for (const e of saved.locked ?? []) this.lockedIn(id).add(e);
                this.note(id, saved);
            }
        await this.relate();
    }

    /** Plans to read those chats afresh whose messages were kept without whom they name and what they answer. */
    private async relate(): Promise<void> {
        const old = [...this.depth].flatMap(([id, d]) => (d.related || this.goals.has(id) ? [] : id));
        if (old.length) await this.plan(old);
    }

    /** Reads a chat's loaded messages soon, without holding up the page. */
    read(chatId: string): void {
        this.queue.add(chatId);
        if (this.working) return;
        this.working = true;
        setTimeout(() => this.work());
    }

    /** Waits until the chats that changed were read. */
    async caughtUp(): Promise<void> {
        while (this.working) await new Promise((r) => setTimeout(r, 50));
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
        if (this.cleared) return;
        const timeline = room.getLiveTimeline();
        const events = timeline.getEvents();
        for (const e of events) this.take(room, e);
        const [first] = events;
        if (!first) return;
        const from = timeline.getPaginationToken(sdk.EventTimeline.BACKWARDS);
        this.note(room.roomId, { from, at: first.getTs(), pages: 0, related: true });
    }

    /** Remembers how far back a chat was read. Never goes back to a shorter reach. */
    private note(id: string, depth: Depth): void {
        const old = this.depth.get(id);
        if (old && (old.from === null || (depth.from !== null && old.at <= depth.at))) return;
        this.setDepth(id, { ...depth, pages: Math.max(depth.pages, old?.pages ?? 0) });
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
        const goal = this.goals.get(id);
        const depth: Depth | null = given && {
            from: given.from,
            at: given.at,
            pages: given.pages,
            ...(given.related ? { related: true } : {}),
            ...(locked.length ? { locked } : {}),
            ...(goal === undefined ? {} : { goal }),
        };
        if (depth) this.depth.set(id, depth);
        else this.depth.delete(id);
        this.change((c) => (c.depth[id] = depth));
    }

    /** Looks at one event, and adds, changes or removes what the index holds of it. */
    private take(room: Room, e: MatrixEvent): void {
        if (this.cleared) return;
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
        const edit = editIn(e, this.client.getSafeUserId());
        if (edit) {
            if (!this.mayKeep(room, edit.of, e)) return;
            const by = e.getSender() ?? "";
            this.change((c) =>
                c.edit.push({ chatId, id: edit.of, by, text: edit.text, names: edit.names, at: e.getTs(), edit: id }),
            );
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

    /** Adds a message to the index. */
    private index(room: Room, e: MatrixEvent): void {
        const me = this.client.getSafeUserId();
        const m = toMessage(room, e, me, true);
        const entry = entryOf(m, aboutMe(room, e, me));
        if (!entry) return;
        const version = m.edited && e.replacingEvent();
        if (version) entry.edit = { id: version.getId() ?? "", at: version.getTs() };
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
            this.told();
        });
    }

    /** The server skipped messages, so nothing older follows on from what is loaded now. */
    reset(chatId: string): void {
        this.restarted.add(chatId);
        this.unread.forget(chatId);
        this.locked.delete(chatId);
        this.setDepth(chatId, null);
    }

    /** Drops everything the index holds of a chat, for example after leaving it. */
    forget(chatId: string): void {
        if (!this.depth.has(chatId)) return;
        this.reset(chatId);
        this.change((c) => c.forget.push(chatId));
    }

    /** Deletes everything the index holds. */
    async clear(): Promise<void> {
        await this.desk.clear();
        this.empty();
    }

    /** Forgets what was read, as the cleared index did. */
    private empty(): void {
        this.cleared = true;
        this.depth.clear();
        this.locked.clear();
        this.goals.clear();
        this.next = noChange();
        this.told();
    }

    /** Fills the index again after it was cleared, beginning with what is loaded in these chats. */
    wake(chatIds: string[]): void {
        this.cleared = false;
        this.seen = new WeakMap();
        this.change((c) => (c.wake = true));
        for (const id of chatIds) this.read(id);
    }

    /** How many messages can't be read yet, in these chats or in all of them. */
    lockedCount(chatIds: string[] = [...this.locked.keys()]): number {
        return chatIds.reduce((n, id) => n + (this.locked.get(id)?.size ?? 0), 0);
    }

    /**
     * Plans to read every chat afresh, back to the oldest message that is kept of it. After a long gap that can be older
     * than what the chat was read back to since.
     */
    async aim(): Promise<void> {
        await this.plan([...this.depth.keys()]);
    }

    /** Plans to read these chats afresh. */
    private async plan(chatIds: string[]): Promise<void> {
        const oldest = await this.desk.oldest();
        for (const id of chatIds) {
            const depth = this.depth.get(id);
            if (!depth) continue;
            const at = depth.from === null ? 0 : Math.min(depth.at, oldest[id] ?? Infinity);
            this.goals.set(id, { at, begun: false });
            this.setDepth(id, depth);
        }
    }

    /** Takes a chat off the plan. */
    settle(chatId: string): void {
        if (this.goals.delete(chatId)) this.setDepth(chatId, this.depth.get(chatId) ?? null);
    }

    /** Whether a chat reaches as far back as planned. */
    private isThere(chatId: string): boolean {
        const depth = this.depth.get(chatId);
        return !depth || depth.from === null || depth.at <= (this.goals.get(chatId)?.at ?? Infinity);
    }

    /**
     * Drops what is kept of a chat, and reads what is loaded of it. Without loaded messages nothing would lead back to
     * the older ones, so then the chat stays as it is.
     */
    private renew(chatId: string): boolean {
        const room = this.client.getRoom(chatId);
        const events = room?.getLiveTimeline().getEvents() ?? [];
        if (!room || !events.length) return false;
        for (const e of events) this.seen.delete(e);
        const goal = this.goals.get(chatId);
        if (goal) this.goals.set(chatId, { ...goal, begun: true });
        this.locked.delete(chatId);
        this.setDepth(chatId, null);
        this.change((c) => c.forget.push(chatId));
        this.readRoom(room);
        return true;
    }

    /** Where the loaded messages of a chat go on into the past, if it has to be read further than that. */
    private wayBack(chatId: string): string | undefined {
        const timeline = this.client.getRoom(chatId)?.getLiveTimeline();
        const at = timeline?.getEvents()[0]?.getTs() ?? 0;
        const token = timeline?.getPaginationToken(sdk.EventTimeline.BACKWARDS);
        return at > (this.goals.get(chatId)?.at ?? Infinity) ? (token ?? undefined) : undefined;
    }

    /**
     * Reads a planned chat afresh, or goes on where that was interrupted. What is kept of it is only dropped once the
     * server has given its first page, so nothing is lost while there is no connection or if the server refuses. `ask`
     * makes the requests, and gives nothing for one that was refused.
     */
    async refresh(chatId: string, ask: <T>(request: () => Promise<T>) => Promise<T | undefined>): Promise<void> {
        const goal = this.goals.get(chatId);
        if (goal && !goal.begun) {
            const from = this.wayBack(chatId);
            const first = from === undefined ? undefined : await ask(() => this.ask(chatId, from));
            if ((from !== undefined && !first) || !this.renew(chatId)) {
                this.settle(chatId);
                return;
            }
            if (first) await this.takeIn(chatId, first);
        }
        await this.unlock(chatId);
        while (!this.isThere(chatId)) {
            const from = this.depth.get(chatId)?.from;
            await ask(() => this.readPage(chatId));
            // The server has no more of it, or doesn't say how to go on.
            if (this.depth.get(chatId)?.from === from) break;
        }
        this.settle(chatId);
    }

    /** Searches the index, and says how much of the chats it covers. */
    async find(query: string, chatIds?: string[], narrow?: Narrow): Promise<Results & Reach> {
        const found = await this.desk.find(query, chatIds, narrow);
        const depths = (chatIds ?? []).map((id) => this.depth.get(id));
        const whole = depths.length > 0 && depths.every((d) => d?.from === null);
        const locked = this.lockedCount(chatIds);
        if (whole || !depths.length || depths.some((d) => !d)) return { ...found, whole, locked };
        return {
            ...found,
            whole,
            locked,
            since: Math.max(...depths.flatMap((d) => (typeof d?.from === "string" ? d.at : []))),
        };
    }

    /** Collects Activity from the index, and says how much of the chats it covers. */
    async activity(request: ActivityRequest): Promise<Collected & { whole: boolean; locked: number; pending: number }> {
        const found = await this.desk.activity({ ...request, unread: this.unread.of(this.client, request.unread) });
        const depths = request.chatIds.map((id) => this.depth.get(id));
        const pending = depths.filter((d) => d && (!d.related || d.goal)).length;
        const whole = depths.length > 0 && !pending && depths.every((d) => d?.from === null);
        return { ...found, whole, pending, locked: this.lockedCount(request.chatIds) };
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
    async unlock(chatId: string): Promise<void> {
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

    /** Whether search never read older messages of a chat by itself. */
    isNew(chatId: string): boolean {
        return this.depth.get(chatId)?.pages === 0;
    }

    /** Asks the server for the messages of a chat before a place in it. */
    private async ask(chatId: string, from: string): Promise<Page> {
        return { from, ...(await this.client.createMessagesRequest(chatId, from, PAGE, sdk.Direction.Backward)) };
    }

    /** Reads the next page of older messages in a chat, and adds them to the index. */
    async readPage(chatId: string): Promise<void> {
        const from = this.depth.get(chatId)?.from;
        if (typeof from === "string" && this.client.getRoom(chatId))
            await this.takeIn(chatId, await this.ask(chatId, from));
    }

    /** Adds a page to the index. The chat reaches further back if the page follows on from what was read. */
    private async takeIn(chatId: string, page: Page): Promise<void> {
        const room = this.client.getRoom(chatId);
        if (!room) return;
        const map = this.client.getEventMapper();
        const events = page.chunk.map((raw) => map({ ...raw, room_id: chatId }));
        await Promise.all(events.map((e) => this.client.decryptEventIfNeeded(e)));
        for (const e of events) {
            this.take(room, e);
            // Its key can still arrive, from the backup or another device.
            if (e.isDecryptionFailure()) e.on(sdk.MatrixEventEvent.Decrypted, () => this.take(room, e));
        }
        this.unread.passed(room, events, page);
        const depth = this.depth.get(chatId);
        if (depth?.from !== page.from) return;
        this.setDepth(chatId, {
            from: page.end ?? null,
            at: events.at(-1)?.getTs() ?? depth.at,
            pages: depth.pages + 1,
            ...(depth.related ? { related: true } : {}),
        });
    }
}
