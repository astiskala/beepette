import * as sdk from "matrix-js-sdk";
import type { MatrixClient, MatrixEvent } from "matrix-js-sdk";
import type { Chat } from "../domain/types.ts";
import { applyEdit, isEditOf } from "./edits.ts";
import { isMessage } from "./messages.ts";
import { createdAt } from "./rooms.ts";

/** How many chats to look up at the same time. */
const AT_ONCE = 4;
/** How far back to look for a chat's newest message. */
const REACH = { pages: 5, size: 50 };
/** Stands before the event of a chat that holds more than was searched, so it may have a message after all. */
const UNFINISHED = "?";

/** What the lookups need from the source. */
interface Host {
    /** The client, once there is one. */
    client(): MatrixClient | undefined;
    /** Whether the chat is still shown and has no known message. */
    wanted(chatId: string): boolean;
    /** The server's newest message is known now, whatever was saved before. */
    found(chatId: string): void;
    /** The message found became readable. */
    changed(chatId: string): void;
    /** The chat has no message. */
    empty(chatId: string): void;
}

/** Finds the newest message of chats the first sync left empty. One that looks archived may have a newer message. */
export class Lookups {
    readonly newest = new Map<string, MatrixEvent>();
    /** Chats where no message was found, with the newest event they held then. Marked if the search stopped early. */
    readonly blank: Map<string, string>;
    private readonly queue: string[] = [];
    private running = 0;
    private readonly asked = new Set<string>();
    /** Chats whose lookup was cut off. Not tried again by itself, or being offline would mean asking all the time. */
    private readonly failed = new Set<string>();

    constructor(
        blank: Record<string, string>,
        private readonly host: Host,
    ) {
        this.blank = new Map(Object.entries(blank));
    }

    /** Plans a lookup for each chat that has no known message, the latest first. One with no date goes by its room's age. */
    ask(chats: Chat[]): void {
        const age = (c: Chat) => {
            const room = this.host.client()?.getRoom(c.id);
            return c.lastActivity || (room ? createdAt(room) : 0);
        };
        const missing = chats
            .filter((c) => (!this.asked.has(c.id) || this.blank.has(c.id)) && this.host.wanted(c.id))
            .filter((c) => this.blank.get(c.id)?.replace(UNFINISHED, "") !== this.lastEvent(c.id));
        for (const c of missing.toSorted((a, b) => Number(a.archived) - Number(b.archived) || age(b) - age(a))) {
            // Something was added since, so the chat may not be empty any more.
            this.blank.delete(c.id);
            this.asked.add(c.id);
            this.queue.push(c.id);
        }
        this.drain();
    }

    /** The connection is back, so what it cut off can be asked again. */
    retry(chats: Chat[]): void {
        if (!this.failed.size) return;
        for (const id of this.failed) this.asked.delete(id);
        this.failed.clear();
        this.ask(chats);
    }

    /** What was found, or known before, has been deleted. */
    again(id: string): void {
        this.newest.delete(id);
        this.asked.delete(id);
    }

    /** Whether the chat is known to hold no message. That counts only if nothing was added since. */
    isEmpty(id: string): boolean {
        return this.blank.get(id) === this.lastEvent(id);
    }

    /** The id of the last loaded event, to notice later whether anything was added. */
    private lastEvent(id: string): string {
        return this.host.client()?.getRoom(id)?.getLiveTimeline().getEvents().at(-1)?.getId() ?? "";
    }

    /** Starts the lookups that wait, a few at a time. */
    private drain(): void {
        for (let id; this.running < AT_ONCE && (id = this.queue.shift());) {
            if (!this.host.wanted(id)) continue;
            this.running++;
            void this.lookUp(id).finally(() => {
                this.running--;
                this.drain();
            });
        }
    }

    /** Finds the newest message of one chat on the server, and tells the host what came of it. */
    private async lookUp(id: string): Promise<void> {
        const client = this.host.client();
        if (!client) return;
        const last = this.lastEvent(id);
        try {
            const event = await newestMessage(client, id);
            if (!event || event === "unfinished") {
                this.blank.set(id, event ? UNFINISHED + last : last);
                this.host.empty(id);
                return;
            }
            this.blank.delete(id);
            this.newest.set(id, event);
            // The library doesn't pass this on for an event it already knew.
            event.on(sdk.MatrixEventEvent.Decrypted, () => this.host.changed(id));
            this.host.found(id);
        } catch {
            // The chat still opens normally, only its preview stays empty until then.
            this.failed.add(id);
        }
    }
}

/** Puts the edits among newer events into a message. */
async function applyEdits(client: MatrixClient, event: MatrixEvent, newer: MatrixEvent[]): Promise<void> {
    for (const e of newer.filter((x) => isEditOf(x, event))) {
        await client.decryptEventIfNeeded(e);
        if (!e.isDecryptionFailure()) applyEdit(e, [event]);
    }
}

/** Beeper's server ignores a filter on event types, so this reads past settings changes and reactions itself. */
async function newestMessage(client: MatrixClient, id: string): Promise<MatrixEvent | "unfinished" | undefined> {
    const map = client.getEventMapper();
    /** Read before the message, so written after it. */
    const newer: MatrixEvent[] = [];
    let from: string | null = null;
    for (let page = 0; page < REACH.pages; page++) {
        const res = await client.createMessagesRequest(id, from, REACH.size, sdk.Direction.Backward);
        // The people who wrote these, whom the first sync left out.
        const state = client.getRoom(id)?.getLiveTimeline().getState(sdk.EventTimeline.FORWARDS);
        state?.setUnknownStateEvents((res.state ?? []).map(map));
        for (const raw of res.chunk) {
            const event = map({ ...raw, room_id: id });
            if (!isMessage(event)) {
                newer.push(event);
                continue;
            }
            await client.decryptEventIfNeeded(event);
            if (!isMessage(event)) continue;
            await applyEdits(client, event, newer);
            return event;
        }
        if (!res.end) return undefined;
        from = res.end;
    }
    return "unfinished";
}
