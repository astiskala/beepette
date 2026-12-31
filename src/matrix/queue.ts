/**
 * @file What the outbox keeps of a message, where its files wait, and how it shows in the chat until it has been sent.
 */

import type { MatrixEvent, Room } from "matrix-js-sdk";
import type { Outbox, Queued } from "../domain/outbox.ts";
import type { Draft } from "../source/source.ts";
import { peopleIn } from "../domain/mentions.ts";
import { bodyText, lastingCopy } from "../domain/preview.ts";
import type { Body, Message, Small } from "../domain/types.ts";
import { deletedIn } from "./latest.ts";
import type { Place } from "./rooms.ts";

/** Begins the id of every message sent from here. */
export const OURS = "beepette-";
/** Whether a message was sent by this browser. Beeper adds those written in a network's own app without a report. */
export const isFromHere = (e: MatrixEvent): boolean =>
    (e.getTxnId() ?? e.getUnsigned().transaction_id)?.startsWith(OURS) === true;

/** The ids of the people a message mentions. */
const told = ({ body }: Message): string[] => peopleIn(body.kind === "text" ? (body.rich ?? []) : []).map((p) => p.id);
/** The size of a small picture, without the picture itself. */
const sizeOf = ({ width, height, bytes }: Small): Small => ({ width, height, bytes });

/** What the outbox keeps of a message. Its place is fixed here. */
export function queue(id: string, chatId: string, place: Place, at: number, draft: Draft): Omit<Queued, "state"> {
    const { text, rich, edits, file, replyTo, poll, spot, thread } = draft;
    const quoted = thread?.first ?? replyTo;
    return {
        id,
        chatId,
        ...place,
        text,
        at,
        ...(rich ? { rich } : {}),
        ...(edits ? { edits: edits.id, editsAt: edits.at, told: told(edits) } : {}),
        // Each option keeps its id however often the poll is tried.
        ...(poll
            ? { poll: { most: poll.most, options: poll.options.map((t) => ({ id: crypto.randomUUID(), text: t })) } }
            : {}),
        ...(spot ? { spot } : {}),
        ...(file ? { file: file.info } : {}),
        ...(file?.small ? { small: sizeOf(file.small) } : {}),
        ...(quoted
            ? { replyTo: { id: quoted.id, senderName: quoted.senderName, text: bodyText(lastingCopy(quoted).body) } }
            : {}),
        ...(thread ? { thread: { id: thread.first.id, last: thread.last } } : {}),
    };
}

/** The name of the smaller picture stored beside a message's file. */
export const smallOf = (id: string): string => `${id}.small`;
/** Whether a stored file is the small picture that goes with another file. */
const isSmall = (name: string): boolean => name.endsWith(".small");

/** Where queued messages, and the files that belong to them, are kept until they have been sent. */
export interface QueueStore {
    /** Saves the whole queue in place of the one before. */
    saveOutbox(items: Queued[]): Promise<void>;
    /** Saves a file under this name. */
    putFile(id: string, file: Blob): Promise<void>;
    /** Reads a saved file. Undefined if there is none. */
    getFile(id: string): Promise<ArrayBuffer | undefined>;
    /** Deletes a saved file. */
    dropFile(id: string): Promise<void>;
}

/** Keeps nothing. For tests that send without storage. */
export const NOWHERE: QueueStore = {
    saveOutbox: () => Promise.resolve(),
    putFile: () => Promise.resolve(),
    getFile: () => Promise.resolve(undefined),
    dropFile: () => Promise.resolve(),
};

/** Holds a file in memory until it has been saved. Its message can't leave before that. */
export class QueuedFiles {
    private readonly fresh = new Map<string, Blob>();
    private readonly writing = new Map<string, Promise<void>>();
    private readonly failed = new Set<string>();

    constructor(private readonly store: QueueStore) {}

    /** Keeps a file until its message is sent, in memory at once and in storage as soon as possible. */
    private add(id: string, file: Blob): Promise<void> {
        this.fresh.set(id, file);
        const write = this.store.putFile(id, file).then(
            () => {
                this.fresh.delete(id);
                this.failed.delete(id);
            },
            (e: unknown) => {
                if (this.fresh.has(id)) this.failed.add(id);
                throw e;
            },
        );
        this.writing.set(id, write);
        const done = () => {
            if (this.writing.get(id) === write) this.writing.delete(id);
        };
        write.then(done, done);
        return write;
    }

    /** True while this page holds the only copy of a file. */
    get unsaved(): boolean {
        return [...this.failed].some((id) => !isSmall(id));
    }

    /** Resolves once a message's file is saved, trying again if that failed before. The smaller picture may be lost. */
    async secure(id: string): Promise<void> {
        const file = this.failed.has(id) ? this.fresh.get(id) : undefined;
        await (this.writing.get(id) ?? (file && this.add(id, file)));
    }

    /** Reads a file that waits to be sent, from memory if it is still there. */
    async read(id: string): Promise<ArrayBuffer | undefined> {
        return this.fresh.get(id)?.arrayBuffer() ?? this.store.getFile(id);
    }

    /** Reads a file that waits to be sent, as a file of this type. */
    async load(id: string, type: string): Promise<Blob> {
        const data = await this.read(id);
        if (!data) throw new Error("This file is no longer here.");
        return new Blob([data], { type });
    }

    /** Keeps a message's file, and the smaller picture that goes with it. */
    addAll(id: string, { data, small }: NonNullable<Draft["file"]>): void {
        // Whoever sends the message asks `secure` whether this worked.
        this.add(id, data).catch(() => undefined);
        if (small) this.add(smallOf(id), small.data).catch(() => undefined);
    }

    /** Drops everything that was kept for one message. */
    dropAll({ id, file, small }: Queued): void {
        if (file) this.drop(id);
        if (small) this.drop(smallOf(id));
    }

    /** Drops one file, once it isn't being written any more. */
    private drop(id: string): void {
        this.fresh.delete(id);
        this.failed.delete(id);
        // Only once it is written, or it would come back.
        void (this.writing.get(id) ?? Promise.resolve())
            .catch(() => undefined)
            .then(() => this.store.dropFile(id))
            .catch(() => undefined);
    }
}

/** How far a queued message is, the way a sent one shows it. */
const state = (q: Queued): Pick<Message, "delivery" | "queuedId" | "problem"> => ({
    delivery: q.state,
    queuedId: q.id,
    ...(q.problem ? { problem: q.problem } : {}),
});

/** What a message shows while it still waits. */
function queuedBody({ file, poll, spot, text, rich }: Queued): Body {
    if (poll) {
        const options = poll.options.map((o) => ({ ...o, count: 0, mine: false }));
        return { kind: "poll", question: text, options, most: poll.most, voters: 0 };
    }
    if (spot) return { kind: "location", text, at: spot };
    const formatting = rich ? { rich } : {};
    return file
        ? { ...file, ...(text ? { caption: text } : {}), ...formatting }
        : { kind: "text", text, ...formatting };
}

/** A queued message in the form that the chat shows. */
export const queuedMessage = (q: Queued, me: string): Message => ({
    id: `queued-${q.id}`,
    chatId: q.chatId,
    senderId: me,
    senderName: "You",
    mine: true,
    at: q.at,
    body: queuedBody(q),
    ...state(q),
    ...(q.edits ? { edited: true } : {}),
    ...(q.replyTo ? { replyTo: q.replyTo } : {}),
    ...(q.thread ? { thread: q.thread.id } : {}),
});

/** What the chat list says about a message that is stuck. */
export const stuckPreview = (q: Queued): string => {
    const text = bodyText(queuedMessage(q, "").body);
    const [failed, unsure] = q.edits ? ["Edit not sent", "Edit may not be sent"] : ["Not sent", "May not be sent"];
    return `${q.state === "failed" ? failed : unsure}: ${text}`;
};

/** Adds what this browser still holds: new messages at the end, and edits on the messages they change. */
export function withQueued(messages: Message[], queued: readonly Queued[], me: string): Message[] {
    const edits = new Map(queued.flatMap((q) => (q.edits ? [[q.edits, q] as const] : [])));
    const placed = new Set<Queued>();
    const shown = messages.map((m) => {
        const q = edits.get(m.id);
        if (!q || m.body.kind !== "text") return m;
        placed.add(q);
        const body = { kind: "text" as const, text: q.text, ...(q.rich ? { rich: q.rich } : {}) };
        return { ...m, body, edited: true, ...state(q) };
    });
    // An edit whose message isn't loaded still holds up the chat, so it is shown by itself.
    return [...shown, ...queued.filter((q) => !placed.has(q)).map((q) => queuedMessage(q, me))];
}

/**
 * Settles the queued messages of a chat that have turned up in it, since those were sent whatever the request said, and
 * drops the words of deleted ones that they quote.
 */
export function settleQueue(outbox: Outbox, room: Room, me: string): void {
    if (!outbox.in(room.roomId).length) return;
    outbox.unquote(room.roomId, deletedIn(room), "Message deleted");
    const here = new Set(outbox.in(room.roomId).map((q) => q.id));
    for (const e of room.getLiveTimeline().getEvents()) {
        const id = e.status === null && e.getSender() === me && (e.getTxnId() ?? e.getUnsigned().transaction_id);
        if (id && here.has(id)) outbox.confirm(id);
    }
}
