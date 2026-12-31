/**
 * @file The queue that every message, edit, file and poll leaves through. The rules it keeps are under "Sending" in
 * docs/architecture.md.
 */

import type { Media, Message, Rich, Small, Spot } from "./types.ts";
import type { Stage } from "./unsent.ts";

/** One message the person asked to send. The chat, account and id are set once and never change. */
export interface Queued {
    /** Also the transaction id, so the server can recognise a repeat. */
    readonly id: string;
    readonly chatId: string;
    readonly accountId: string;
    /**
     * Which of the person's accounts on that network, by the network's own id. Null if the chat doesn't say, missing in
     * older items.
     */
    readonly login?: string | null;
    readonly text: string;
    readonly rich?: Rich[];
    /** The message this one replaces. */
    readonly edits?: string;
    /** When that one was sent, for the network's time limit. Missing in older items. */
    readonly editsAt?: number;
    /** Its contents are stored beside the outbox, under this item's id. */
    readonly file?: Media;
    /** Where the file went, so another try doesn't upload it twice. */
    uploaded?: Record<string, unknown>;
    /** A smaller picture for the file, stored beside it. */
    readonly small?: Small;
    uploadedSmall?: Record<string, unknown>;
    readonly spot?: Spot;
    /** A poll. Its question is the text. */
    readonly poll?: { options: { id: string; text: string }[]; most: number };
    /** People the message named before this edit. They aren't told again. */
    readonly told?: string[];
    /** In a thread, its first message. */
    replyTo?: NonNullable<Message["replyTo"]>;
    /** The ids of the message that started its thread, and of the newest one there when this was written. */
    readonly thread?: { id: string; last: string };
    readonly at: number;
    state: "waiting" | "sending" | "failed" | "unknown";
    /** An earlier try may have arrived. Whatever becomes of the next one, it can't be called unsent any more. */
    doubt?: true;
    problem?: string;
}

/** How far each message of one chat's queue is, in order. One that can't leave before another is settled is blocked. */
export function progressOf(queue: readonly Queued[]): { item: Queued; stage: Stage }[] {
    let stuck = false;
    return queue.map((item) => {
        const stage = stuck && item.state === "waiting" ? "blocked" : item.state;
        stuck ||= item.state === "failed" || item.state === "unknown";
        return { item, stage };
    });
}

/** Whether a message may have left this browser, so that sending its words again could repeat it. */
export const mayHaveLeft = ({ state, doubt }: Queued): boolean => state === "sending" || state === "unknown" || !!doubt;

/** How a message stands after a try that certainly didn't send it. An earlier one may have. */
const unsent = ({ doubt }: Queued): Queued["state"] => (doubt ? "unknown" : "failed");

/** What became of an attempt to send a message. */
export type Outcome =
    | { kind: "accepted" }
    /** Certainly not sent. */
    | { kind: "rejected"; reason: string }
    /** The request left, and no answer came back. */
    | { kind: "unknown" }
    /** Certainly not sent, and worth another try by itself. */
    | { kind: "later"; ms: number };

/** What the queue needs from the outside: a place to save, a way to send, and someone to tell. */
export interface OutboxIo {
    /** Saves the whole queue in place of the one before. */
    save(items: Queued[]): Promise<void>;
    /** Resolves once whatever belongs to the message, such as its file, is saved too. It can't leave before that. */
    secure(item: Queued): Promise<void>;
    /** `keep` saves what was added to the item on the way, such as where its file went. */
    deliver(item: Queued, keep: () => Promise<void>): Promise<Outcome>;
    /** The person gave up on a message. */
    dropped(item: Queued): void;
    /** Sent or dropped, and gone from storage too, so whatever was kept for it can go. */
    finished(item: Queued): void;
    /** Something in this chat's queue changed, so the screen has to be drawn again. */
    changed(chatId: string): void;
    /** Saving began to fail, or works again. */
    trouble(): void;
}

/** The wait before saving is tried again, doubled each time up to the second one. */
const [SAVE_AGAIN, SAVE_AGAIN_MOST] = [1000, 60_000];

/** Shown on a message that never left, because it couldn't be saved first. */
export const UNSAVED = "This browser couldn't save it, so keep this page open. Its storage may be full.";

/**
 * Sends each chat's messages one at a time, in order. A message is saved before it can leave, so a crash
 * can't lose it. One whose outcome is unknown is never repeated without the person, and holds back those after it.
 */
export class Outbox {
    private items: Queued[] = [];
    private readonly busy = new Set<string>();
    /** Chats the server asked to wait with. */
    private readonly paused = new Set<string>();
    private online = false;
    private saving = Promise.resolve();
    private lost = false;
    /** Sent or dropped, but perhaps still in storage. */
    private retired: Queued[] = [];
    private again = SAVE_AGAIN;
    private timer: ReturnType<typeof setTimeout> | undefined;
    private stopped = false;

    constructor(private readonly io: OutboxIo) {}

    /** Takes over what an earlier page left behind. Nothing old goes out by itself. */
    restore(items: Queued[]): void {
        this.items = items.map((i) => {
            if (i.state === "sending") return { ...i, state: "unknown" };
            if (i.state === "waiting") {
                return { ...i, state: unsent(i), problem: "Beepette closed before it was sent." };
            }
            return i;
        });
    }

    /** The messages that still wait in one chat, oldest first. */
    in(chatId: string): readonly Queued[] {
        return this.items.filter((i) => i.chatId === chatId);
    }

    /** How many messages wait in all chats together. */
    get size(): number {
        return this.items.length;
    }

    /** The chats that have messages waiting. */
    chats(): string[] {
        return [...new Set(this.items.map((i) => i.chatId))];
    }

    /** Whether a message is still in the queue. */
    has(id: string): boolean {
        return this.items.some((i) => i.id === id);
    }

    /** Puts a message at the end of its chat's queue, and starts sending if nothing is ahead of it. */
    add(item: Omit<Queued, "state">): void {
        const queued: Queued = { ...item, state: "waiting" };
        this.items.push(queued);
        this.io.changed(item.chatId);
        this.keep(queued);
        void this.pump(item.chatId);
    }

    /** True while storage lacks something, or still holds a message that is done with and would come back. */
    get unsaved(): boolean {
        return this.lost;
    }

    /** Nothing more leaves or is saved. */
    stop(): void {
        this.stopped = true;
        this.online = false;
        clearTimeout(this.timer);
    }

    /** Resolves once everything asked for so far is saved, and says whether it was. */
    async settled(): Promise<boolean> {
        await this.saving;
        return !this.lost;
    }

    /** Saved even while it can't leave yet, so closing the page doesn't lose it. If that fails, the person has to know. */
    private keep(item: Queued): void {
        void Promise.all([this.save(), this.io.secure(item)]).catch(() => {
            if (item.state === "waiting" && this.items.includes(item)) this.mark(item, unsent(item), UNSAVED);
        });
    }

    /** Whether messages can leave now. */
    get isOnline(): boolean {
        return this.online;
    }

    /** Holds every queue while there is no connection, and carries on once there is one. */
    setOnline(online: boolean): void {
        if (online === this.online || this.stopped) return;
        this.online = online;
        if (online) for (const id of this.chats()) void this.pump(id);
    }

    /** The person asked for another try. The same id is used, so the server can drop a repeat. */
    retry(id: string): void {
        const item = this.items.find((i) => i.id === id);
        if (item?.state !== "failed" && item?.state !== "unknown") return;
        if (item.state === "unknown") item.doubt = true;
        item.state = "waiting";
        delete item.problem;
        this.io.changed(item.chatId);
        this.keep(item);
        void this.pump(item.chatId);
    }

    /** Returns false while the message is on its way, when it's too late to stop it. */
    discard(id: string): boolean {
        const item = this.items.find((i) => i.id === id);
        if (!item || item.state === "sending") return false;
        this.remove(item);
        this.io.dropped(item);
        return true;
    }

    /** The message turned up in the chat, which settles any doubt. */
    confirm(id: string): void {
        const item = this.items.find((i) => i.id === id);
        if (item) this.remove(item);
    }

    /** Takes the words of deleted messages out of the replies to them. */
    unquote(chatId: string, gone: ReadonlySet<string>, text: string): void {
        const quoting = this.items.filter((q) => q.chatId === chatId && q.replyTo && gone.has(q.replyTo.id));
        const stale = quoting.filter((q) => q.replyTo?.text !== text);
        for (const q of stale) if (q.replyTo) q.replyTo = { ...q.replyTo, text };
        if (stale.length) void this.save().catch(() => undefined);
    }

    /** Takes a message off the queue. What belongs to it is only cleaned up once the shorter queue is saved. */
    private take(item: Queued): void {
        this.items = this.items.filter((i) => i !== item);
        this.retired.push(item);
        this.io.changed(item.chatId);
    }

    /** Takes a message off for good, saves that, and moves on to the next one. */
    private remove(item: Queued): void {
        this.take(item);
        void this.save().catch(() => undefined);
        void this.pump(item.chatId);
    }

    /** Saves run one after another, so an older list can never overwrite a newer one. */
    private save(): Promise<void> {
        const next = this.saving.then(async () => {
            const { retired } = this;
            this.retired = [];
            try {
                await this.io.save(structuredClone(this.items));
            } catch (e) {
                this.retired.unshift(...retired);
                throw e;
            }
            for (const item of retired) this.io.finished(item);
        });
        this.saving = next.then(
            () => this.savedNow(true),
            () => this.savedNow(false),
        );
        return next;
    }

    /** Only saving is tried again here. Nothing is sent because of it. */
    private savedNow(ok: boolean): void {
        clearTimeout(this.timer);
        if (!ok && !this.stopped) this.timer = setTimeout(() => void this.save().catch(() => undefined), this.again);
        this.again = ok ? SAVE_AGAIN : Math.min(this.again * 2, SAVE_AGAIN_MOST);
        if (ok !== this.lost) return;
        this.lost = !ok;
        this.io.trouble();
    }

    /** Sends a chat's messages one by one, so they arrive in the order they were written. */
    private async pump(chatId: string): Promise<void> {
        if (this.busy.has(chatId)) return;
        this.busy.add(chatId);
        try {
            for (let item = this.next(chatId); item; item = this.next(chatId)) if (!(await this.attempt(item))) break;
        } finally {
            this.busy.delete(chatId);
        }
    }

    /** The message to send next in a chat. Undefined while it has to wait, or needs the person to decide. */
    private next(chatId: string): Queued | undefined {
        const first = this.items.find((i) => i.chatId === chatId);
        return this.online && !this.paused.has(chatId) && first?.state === "waiting" ? first : undefined;
    }

    /** Saves one message and sends it. Returns false when the ones after it have to wait. */
    private async attempt(item: Queued): Promise<boolean> {
        try {
            await this.io.secure(item);
            // It may have been dropped meanwhile, or the connection may have gone.
            if (this.next(item.chatId) !== item) return true;
            this.mark(item, "sending");
            await this.save();
        } catch {
            if (this.items.includes(item)) this.mark(item, unsent(item), UNSAVED);
            return !this.items.includes(item);
        }
        if (this.stopped) return false;
        // It may have turned up in the chat meanwhile, and then needs no other try.
        if (!this.items.includes(item)) return true;
        // A fault along the way says nothing about whether the message left.
        const outcome = await this.io.deliver(item, () => this.save()).catch((): Outcome => ({ kind: "unknown" }));
        // It may have turned up in the chat before the answer did.
        if (!this.items.includes(item)) return true;
        switch (outcome.kind) {
            case "accepted":
                this.take(item);
                break;
            case "rejected":
                this.mark(item, unsent(item), outcome.reason);
                break;
            case "unknown":
                this.mark(item, "unknown");
                break;
            case "later":
                this.mark(item, "waiting");
                this.paused.add(item.chatId);
                setTimeout(() => {
                    this.paused.delete(item.chatId);
                    void this.pump(item.chatId);
                }, outcome.ms);
        }
        await this.save().catch(() => undefined);
        return outcome.kind !== "later";
    }

    /** Changes how far a message has come, with a reason if something went wrong. */
    private mark(item: Queued, state: Queued["state"], problem?: string): void {
        item.state = state;
        if (problem) item.problem = problem;
        else delete item.problem;
        this.io.changed(item.chatId);
    }
}
