/**
 * @file The live source. It puts the chats together from the parts in this folder, and passes on what the person does
 * to them.
 */

import { fault } from "../source/health.ts";
import { isEqual } from "es-toolkit";
import * as sdk from "matrix-js-sdk";
import type { MatrixClient, MatrixEvent } from "matrix-js-sdk";
import { Outbox, type Queued } from "../domain/outbox.ts";
import type { Message } from "../domain/types.ts";
import type { Changes, Draft, Found, MessagePage, Part, Snapshot, Source, Within } from "../source/source.ts";
import { newGuard, type GuardState } from "./guard.ts";
import { withoutExpired, type Saved } from "./saved.ts";
import { Expiry, LatestMessages } from "./latest.ts";
import { load } from "./media.ts";
import { marksOf, Reminders } from "./marks.ts";
import { Merging } from "./merging.ts";
import { Lookups } from "./lookups.ts";
import type { SearchDesk } from "./messageIndex.ts";
import { isMessage } from "./messages.ts";
import { Pictures } from "./pictures.ts";
import { Overlays } from "./overlays.ts";
import { NOWHERE, OURS, queue, QueuedFiles, settleQueue, type QueueStore } from "./queue.ts";
import * as policy from "./policy.ts";
import * as rooms from "./rooms.ts";
import { startersFor } from "./creating.ts";
import { ChatChanges, UNVERIFIED } from "./chatChanges.ts";
import { Pages } from "./pages.ts";
import { PinOrder } from "./pins.ts";
import { ChatReader, type Known } from "./reading.ts";
import { Searching } from "./searching.ts";
import { TypingNotices } from "./typing.ts";
import { UnsentList } from "./unsent.ts";
import { watch } from "./watch.ts";
import * as writer from "./writer.ts";
import { statusWith } from "./status.ts";

const STARTING = { kind: "connecting", text: "Opening your chats" } as const;

/** Why nothing leaves a browser that the account hasn't verified. */
const CANT_SEND = "This browser isn't verified, so it can't send.";

/** A Matrix account as the interface sees it. It starts from the saved snapshot and catches up when the client is ready. */
export class MatrixSource implements Source {
    private readonly listeners = new Set<() => void>();
    private client: MatrixClient | undefined;
    private snap: Snapshot;
    private status: Snapshot["status"] = STARTING;
    /** When Beeper last answered. */
    private lastLive: number | undefined;
    private readonly latest: LatestMessages;
    private readonly expiry = new Expiry((id) => this.touch(id));
    private readonly chats = new Map<string, Known>();
    private readonly pages: Pages;
    private readonly reader: ChatReader;
    private readonly changes: ChatChanges;
    private readonly dirty = new Set<string>();
    private timer: ReturnType<typeof setTimeout> | undefined;
    private readonly lookups: Lookups;
    readonly searchCare: Searching;
    private reminders: Reminders | undefined;
    private readonly overlays = new Overlays();
    private readonly pinOrder = new PinOrder();
    private readonly files: QueuedFiles;
    private readonly merging: Merging;
    readonly outbox: Outbox;
    private readonly unsent: UnsentList;

    constructor(
        stored: Saved | undefined,
        private readonly onChange: () => void,
        private readonly guard: GuardState = newGuard(),
        store: QueueStore = NOWHERE,
        desk?: SearchDesk,
        private readonly pictures = new Pictures(),
        private readonly notices = new TypingNotices(guard),
    ) {
        const saved = stored && withoutExpired(stored, Date.now());
        this.snap = {
            ...(saved?.snapshot ?? { networks: [], accounts: [], chats: [], merged: [], first: true }),
            changes: "starting",
            status: STARTING,
        };
        this.files = new QueuedFiles(store);
        this.outbox = new Outbox({
            save: (items) => store.saveOutbox(items),
            secure: ({ id }) => this.files.secure(id),
            deliver: async (item, keep) => {
                if (!this.client || this.snap.changes !== "on") return { kind: "rejected", reason: CANT_SEND };
                const outcome = await writer.deliver(this.client, this.guard, item, {
                    file: (name) => this.files.read(name),
                    stop: () => this.whyNot(item),
                    keep,
                });
                if (outcome.kind === "unknown" || outcome.kind === "rejected") fault("delivery");
                return outcome;
            },
            dropped: (item) => this.client && writer.forget(this.client, item),
            finished: (item) => this.files.dropAll(item),
            changed: (id) => this.touch(id),
            trouble: () => this.setStatus(this.status),
        });
        const shared = {
            client: () => (this.snap.changes === "on" ? this.client : undefined),
            chat: (id: string) => this.chats.get(id)?.chat,
            subscribe: (l: () => void) => this.subscribe(l),
        };
        this.changes = new ChatChanges(guard, this.overlays, {
            ...shared,
            chats: () => [...this.chats.values()].map((k) => k.chat),
            newest: (id) => this.chats.get(id)?.newest,
            latestId: (id) => this.latest.get(id)?.id,
            touch: (id) => this.touch(id),
        });
        this.merging = new Merging(guard, {
            ...shared,
            merged: () => this.snap.merged,
            labels: () => this.snap.labels ?? [],
            refresh: () => this.touchAll(),
        });
        this.searchCare = new Searching(desk, {
            chats: () => this.snap.chats,
            hasKeys: () => this.snap.changes === "on",
        });
        this.latest = new LatestMessages(saved?.latest ?? {}, this.settled);
        this.lookups = new Lookups(saved?.blank ?? {}, {
            client: () => this.client,
            wanted: (id) => !this.latest.get(id)?.done && this.chats.has(id),
            found: (id) => {
                this.latest.forget(id);
                this.touch(id);
            },
            changed: (id) => this.touch(id),
            empty: (id) => {
                this.touch(id);
                this.onChange();
            },
        });
        const { latest, lookups, expiry, overlays, outbox, settled } = this;
        this.reader = new ChatReader({ latest, lookups, expiry, overlays, outbox, settled });
        this.unsent = new UnsentList(outbox, expiry, settled);
        this.pages = new Pages({
            client: () => this.client,
            isGroup: (id) => this.chats.get(id)?.chat.group ?? false,
            settled,
            waiting: (id) => outbox.in(id),
            watch: (id, ends) => expiry.watch(id, ends),
            touch: (id) => this.touch(id),
            emit: () => this.emit(),
        });
    }

    /** True while closing the page would lose something the person sent. */
    get unsaved(): boolean {
        return this.outbox.unsaved || this.files.unsaved;
    }

    /** Calls back after every change. Returns a way to stop that. */
    subscribe(l: () => void): () => void {
        this.listeners.add(l);
        return () => void this.listeners.delete(l);
    }

    /** Everything the list needs, as it is now. */
    snapshot(): Snapshot {
        return this.snap;
    }

    /** What to keep for the next visit, without words that have disappeared. */
    saved(): Saved {
        const blank = Object.fromEntries(this.lookups.blank);
        // The queue is saved by itself. A second copy could show a message that has been settled since.
        const snapshot = { ...this.snap, outbox: undefined };
        return withoutExpired({ snapshot, latest: this.latest.saved(), blank }, Date.now());
    }

    /** Ends sending and changing for good, and shows why. What waits stays saved. */
    end(text: string): void {
        this.setStatus({ kind: "offline", text });
        this.setChanges("ended");
        this.outbox.stop();
    }

    /** Shows how the connection is doing. Once it is live, lookups that failed are tried again. */
    setStatus(status: Snapshot["status"]): void {
        if (this.snap.changes === "ended") return;
        this.status = status;
        this.updateOnline();
        if (status.kind === "live" && this.snap.status.kind !== "live") {
            // Whoever sees that the chats are up to date has to see them so.
            this.flush();
            this.searchCare.fill();
            this.lookups.retry(this.snap.chats);
        }
        if (status.kind === "live") this.lastLive = Date.now();
        const shown = statusWith(status, this.outbox.unsaved, this.lastLive);
        if (isEqual(shown, this.snap.status)) return;
        this.snap = { ...this.snap, status: shown };
        this.emit();
    }

    /**
     * Tells the outbox whether there is a connection. It holds messages back rather than letting them leave into one
     * that isn't there.
     */
    private updateOnline(): void {
        this.outbox.setOnline(this.status.kind === "live" && navigator.onLine);
        // What was about to leave now waits, or the other way round, and the outbox has to say so.
        for (const id of this.outbox.chats()) this.touch(id);
    }

    /** Shows whether this browser may write, and tells the guard. */
    setChanges(changes: Changes): void {
        // Answers to earlier questions can come late, and nothing brings an ended session back.
        if (changes === this.snap.changes || this.snap.changes === "ended") return;
        this.guard.changes = changes === "on";
        this.snap = { ...this.snap, changes };
        this.emit();
        this.searchCare.fill();
    }

    /** Starts to show the live chats. Call once the client holds its first complete set of chats. */
    attach(client: MatrixClient): void {
        this.client = client;
        for (const type of ["online", "offline"]) window.addEventListener(type, () => this.updateOnline());
        watch(client, {
            chat: (id) => this.touch(id),
            all: () => this.touchAll(),
            reset: (id) => this.searchCare.reset(id),
        });
        this.reminders = new Reminders(client, (id) => this.touch(id));
        this.pictures.attach(client);
        this.searchCare.attach(client);
        this.touchAll();
        this.flush();
    }

    /** Searches messages, in these chats or in all of them. */
    search(...args: Parameters<Source["search"]>): Promise<Found> {
        return this.searchCare.find(...args);
    }

    /** Reads older messages into the search. Returns whether there are more. */
    searchFurther(chatIds?: string[]): Promise<boolean> {
        return this.searchCare.further(chatIds);
    }

    /** Plans to read every chat again. */
    private touchAll(): void {
        for (const r of this.client?.getRooms() ?? []) this.touch(r.roomId);
    }

    /** Plans to read one chat again. Changes that come close together are read in one go. */
    private touch(id: string): void {
        this.dirty.add(id);
        this.timer ??= setTimeout(() => this.flush(), 50);
    }

    /** Tells everyone who listens that something changed. */
    private emit(): void {
        this.listeners.forEach((l) => l());
    }

    /** Reads the chats that changed, and replaces the snapshot. */
    private flush(): void {
        clearTimeout(this.timer);
        this.timer = undefined;
        const client = this.client;
        if (!client) return;
        const muted = rooms.mutedRooms(client);
        const pins = this.pinOrder.places(client);
        const me = this.me();
        for (const id of this.dirty) {
            this.pages.drop(id);
            const room = client.getRoom(id);
            if (room && rooms.isConversationRoom(room, me)) {
                try {
                    settleQueue(this.outbox, room, me);
                    this.unsent.read(client, room);
                    this.chats.set(id, this.reader.read(client, room, muted.has(id), pins));
                } catch {
                    // One chat with something malformed in it stays as it was, rather than stopping all of them.
                }
                this.searchCare.read(id);
            } else {
                this.chats.delete(id);
                this.unsent.forget(id);
                this.searchCare.forget(id);
            }
        }
        this.dirty.clear();
        const directory = rooms.directory([...this.chats.values()]);
        this.snap = {
            ...this.snap,
            ...directory,
            merged: rooms.mergedChats(client),
            ...marksOf(client, this.reminders),
            unsent: this.outbox.size || undefined,
            outbox: this.unsent.list(me, directory),
            first: undefined,
            maxMerged: rooms.knownLimit(client),
        };
        for (const m of this.snap.merged) this.expiry.watch(m.id, [m.snoozedUntil]);
        for (const r of this.snap.reminders ?? []) this.expiry.watch(r.chatId, [r.at]);
        this.emit();
        this.onChange();
        this.lookups.ask([...this.chats.values()].map((c) => c.chat));
    }

    /**
     * Whether an event is a message to show. Leaves out the library's own copies of messages the outbox is still
     * showing.
     */
    private readonly settled = (e: MatrixEvent): boolean =>
        isMessage(e) &&
        (e.status === null || (e.status === sdk.EventStatus.SENT && !this.outbox.has(e.getTxnId() ?? "")));

    /** The person's own user id, or nothing before there is a client. */
    private me(): string {
        return this.client?.getSafeUserId() ?? "";
    }

    /** The loaded messages of a chat, with those that still wait to be sent at the end. */
    page(id: string): MessagePage {
        return this.pages.get(id);
    }

    /** Loads the next page of older messages, unless one is on its way. */
    loadOlder(id: string): Promise<void> {
        return this.pages.loadOlder(id);
    }

    /** Puts a message in the queue. The chat it goes to is settled here, and doesn't change afterwards. */
    send(chatId: string, draft: Draft): void {
        const place = policy.placeFor(this.client?.getRoom(chatId), this.chats.get(chatId), draft);
        const last = this.pages.get(chatId).messages.at(-1)?.at ?? 0;
        const id = `${OURS}${crypto.randomUUID()}`;
        if (draft.file) this.files.addAll(id, draft.file);
        // A slow clock must not put a new message above older ones.
        this.outbox.add(queue(id, chatId, place, Math.max(Date.now(), last + 1), draft));
    }

    /** Why a queued message may not leave now. */
    private whyNot(item: Queued): string | undefined {
        if (!this.outbox.has(item.id)) return "This was already settled.";
        if (this.snap.changes !== "on") return CANT_SEND;
        return policy.stopQueued(this.client?.getRoom(item.chatId), this.chats.get(item.chatId)?.chat, item);
    }

    /** Tries a message that failed again, because the person asked for it. */
    retry(_chatId: string, queuedId: string): void {
        this.outbox.retry(queuedId);
    }

    /** Drops a message that wasn't sent. */
    discard(_chatId: string, queuedId: string): void {
        this.outbox.discard(queuedId);
    }

    /** Tells the others that the person is typing, or has stopped. */
    typing(chatId: string, on: boolean): void {
        this.notices.say(this.client, chatId, on);
    }

    /** Adds the person's reaction to a message, or takes it back. */
    react(...args: Parameters<Source["react"]>): ReturnType<Source["react"]> {
        return this.changes.react(...args);
    }

    /** Sends the person's vote in a poll. */
    vote(...args: Parameters<Source["vote"]>): ReturnType<Source["vote"]> {
        return this.changes.vote(...args);
    }

    /** Accepts a message request. */
    accept(...args: Parameters<Source["accept"]>): ReturnType<Source["accept"]> {
        return this.changes.accept(...args);
    }

    /** Sets when new messages disappear, or stops that. */
    setTimer(...args: Parameters<Source["setTimer"]>): ReturnType<Source["setTimer"]> {
        return this.changes.setTimer(...args);
    }

    /** Changes a group's name or description. */
    editGroup(...args: Parameters<Source["editGroup"]>): ReturnType<Source["editGroup"]> {
        return this.changes.editGroup(...args);
    }

    /** Adds someone to a group or takes them out. */
    setMember(...args: Parameters<Source["setMember"]>): ReturnType<Source["setMember"]> {
        return this.changes.setMember(...args);
    }

    /** Deletes a chat for the person only. */
    deleteChat(...args: Parameters<Source["deleteChat"]>): ReturnType<Source["deleteChat"]> {
        return this.changes.deleteChat(...args);
    }

    /** Opens a chat with one member of a group, and makes it if there is none yet. */
    startChat(...args: Parameters<Source["startChat"]>): ReturnType<Source["startChat"]> {
        return this.changes.startChat(...args);
    }

    /** The accounts where new chats can be started, as their bridges say now. */
    starters(): ReturnType<Source["starters"]> {
        return startersFor(this.snap.changes === "on" ? this.client : undefined, this.guard, this);
    }

    /** Deletes one of the person's own messages for everyone. */
    remove(...args: Parameters<Source["remove"]>): ReturnType<Source["remove"]> {
        return this.changes.remove(...args);
    }

    /** Changes how a chat is kept, such as pinned or archived. It shows at once. */
    organise(...args: Parameters<Source["organise"]>): ReturnType<Source["organise"]> {
        return this.changes.organise(...args);
    }

    /** Puts these pinned chats in this order. It shows at once. */
    arrangePins(ids: string[]): Promise<void> {
        if (!this.client || this.snap.changes !== "on") return Promise.reject(new Error(UNVERIFIED));
        return this.pinOrder.arrange(this.client, ids, () => this.touchAll());
    }

    /** Merges chats into one, and returns the id of that. */
    merge(...args: Parameters<Source["merge"]>): ReturnType<Source["merge"]> {
        return this.merging.merge(...args);
    }

    /** Adds a chat to a merged one or takes it out. Returns a way to undo that. */
    regroup(...args: Parameters<Source["regroup"]>): ReturnType<Source["regroup"]> {
        return this.merging.regroup(...args);
    }

    /** Puts a chat under a label or takes it out. */
    readonly label: Source["label"] = (...args) => this.merging.label(...args);

    /** Splits a merged chat. Returns a way to make it again. */
    split(...args: Parameters<Source["split"]>): ReturnType<Source["split"]> {
        return this.merging.split(...args);
    }

    /** Loads a profile picture. */
    picture(address: string): Promise<Blob> {
        return this.pictures.get(address);
    }

    /** Loads a file: from this browser if it is still to be sent, and else from the server. */
    async load(message: Message, part: Part, within?: Within): Promise<Blob> {
        const { queuedId, body } = message;
        if (queuedId && "mime" in body) return this.files.load(queuedId, body.mime);
        const event = this.client?.getRoom(message.chatId)?.findEventById(message.id);
        if (!this.client || !event) throw new Error("Still connecting. Try again in a moment.");
        return load(this.client, event.getContent(), part, within);
    }
}
