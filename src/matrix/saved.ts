/** @file What is kept between visits, and the source that shows it until there is a connection. */

import type { MessagePage, SearchCare, Snapshot, Source, Starter } from "../source/source.ts";
import type { Newest } from "../beeper/formats.ts";
import { EXPIRED } from "../domain/preview.ts";
import type { Progress } from "../domain/types.ts";

/** The newest message of a chat, kept because the first sync often holds none. */
export interface Latest extends Newest {
    id: string;
    mine: boolean;
    preview: string;
    /** The preview is readable and names its sender. Otherwise the next start looks the message up again. */
    done?: boolean;
    /** How far it came. Null when there is nothing to tell, and missing in what earlier versions saved. */
    progress?: Progress | null;
    /** When it disappears. Null when that isn't known. */
    until?: number | null;
}

/** What is kept between visits, to show the chats before there is a connection. */
export interface Saved {
    snapshot: Snapshot;
    latest: Record<string, Latest>;
    /** Chats where a lookup found no message, with the newest event they held then. */
    blank?: Record<string, string>;
}

/** What may be written to disk or shown again later: no words of a message whose time is up, or may be. */
export function withoutExpired(saved: Saved, now: number): Saved {
    const expired = Object.entries(saved.latest).filter(([, l]) => l.until === null || (l.until ?? Infinity) <= now);
    if (!expired.length) return saved;
    const texts = new Map(expired.map(([id, l]) => [id, l.preview]));
    const hide = (id: string, preview: string) => (texts.get(id) === preview ? EXPIRED : preview);
    return {
        ...saved,
        snapshot: {
            ...saved.snapshot,
            chats: saved.snapshot.chats.map((c) => {
                if (!texts.has(c.id)) return c;
                const next = { ...c, preview: hide(c.id, c.preview) };
                delete next.progress;
                return next;
            }),
        },
        latest: {
            ...saved.latest,
            ...Object.fromEntries(
                expired.map(
                    ([id, l]) => [id, { ...l, preview: hide(id, l.preview), progress: null, done: false }] as const,
                ),
            ),
        },
    };
}

/** Brings back the chats whose snooze ended since this was saved. */
function awake<T extends { snoozedUntil?: number }>(chats: T[], now: number): T[] {
    return chats.map((c) => {
        if (!c.snoozedUntil || c.snoozedUntil > now) return c;
        const back = { ...c };
        delete back.snoozedUntil;
        return back;
    });
}

const WAITING: MessagePage = { messages: [], hasOlder: false, loading: true };

/** The error for anything that needs a connection too early. */
const notYet = () => new Error("Still connecting. Try again in a moment.");
/** Turns down a change that can't be made yet. */
const STILL_CONNECTING = () => Promise.reject(notYet());
/** The search index before it is there. */
const NO_INDEX: SearchCare = {
    activity: STILL_CONNECTING,
    watch: () => () => undefined,
    coverage: STILL_CONNECTING,
    rebuild: STILL_CONNECTING,
    stop: STILL_CONNECTING,
    clear: STILL_CONNECTING,
};

/** Shows the saved chats at once, then hands over to the live source. Kept free of the Matrix library so it loads fast. */
export class StartingSource implements Source {
    private readonly listeners = new Set<() => void>();
    private live: Source | undefined;
    private snap: Snapshot;

    constructor(stored: Saved | undefined) {
        const saved = stored && withoutExpired(stored, Date.now());
        this.snap = {
            ...(saved?.snapshot ?? { networks: [], accounts: [], first: true }),
            chats: awake(saved?.snapshot.chats ?? [], Date.now()),
            merged: awake(saved?.snapshot.merged ?? [], Date.now()),
            changes: "starting",
            status: { kind: "connecting", text: "Opening your chats" },
        };
    }

    /** Hands over to the live source, and passes on its changes from then on. */
    connect(live: Source): void {
        this.live = live;
        live.subscribe(() => this.emit());
        this.emit();
    }

    /** Shows why connecting failed, and keeps the saved chats on screen. */
    fail(text: string): void {
        this.snap = { ...this.snapshot(), changes: "starting", status: { kind: "offline", text, stuck: true } };
        this.live = undefined;
        this.emit();
    }

    /** Calls back after every change. Returns a way to stop that. */
    subscribe(l: () => void): () => void {
        this.listeners.add(l);
        return () => void this.listeners.delete(l);
    }

    /** Tells everyone who listens that something changed. */
    private emit(): void {
        this.listeners.forEach((l) => l());
    }

    /** The live chats, or the saved ones until then. */
    snapshot(): Snapshot {
        return this.live?.snapshot() ?? this.snap;
    }

    /** The search index, once there is a connection. */
    get searchCare(): SearchCare {
        return this.live?.searchCare ?? NO_INDEX;
    }

    /** The messages of a chat, or a sign that they are still to come. */
    page(id: string): MessagePage {
        return this.live?.page(id) ?? WAITING;
    }

    /** Loads older messages, once there is a connection. */
    async loadOlder(id: string): Promise<void> {
        await this.live?.loadOlder(id);
    }

    /** Accepts a message request, once there is a connection. */
    accept(...args: Parameters<Source["accept"]>): Promise<void> {
        return this.live?.accept(...args) ?? STILL_CONNECTING();
    }

    /** Sets when messages disappear, once there is a connection. */
    setTimer(...args: Parameters<Source["setTimer"]>): Promise<void> {
        return this.live?.setTimer(...args) ?? STILL_CONNECTING();
    }

    /** Changes a group's name or description, once there is a connection. */
    editGroup(...args: Parameters<Source["editGroup"]>): Promise<void> {
        return this.live?.editGroup(...args) ?? STILL_CONNECTING();
    }

    /** Adds someone to a group or takes them out, once there is a connection. */
    setMember(...args: Parameters<Source["setMember"]>): Promise<void> {
        return this.live?.setMember(...args) ?? STILL_CONNECTING();
    }

    /** Deletes a chat for the person only, once there is a connection. */
    deleteChat(...args: Parameters<Source["deleteChat"]>): Promise<void> {
        return this.live?.deleteChat(...args) ?? STILL_CONNECTING();
    }

    /** Starts a chat with someone, once there is a connection. */
    startChat(...args: Parameters<Source["startChat"]>): Promise<string> {
        return this.live?.startChat(...args) ?? STILL_CONNECTING();
    }

    /** The accounts where new chats can be started. None before there is a connection. */
    starters(): Promise<Starter[]> {
        return this.live?.starters() ?? Promise.resolve([]);
    }

    /** Says that the person is typing. Before there is a connection, nobody is told. */
    typing(...args: Parameters<Source["typing"]>): void {
        this.live?.typing(...args);
    }

    /** Changes the order of the pins, once there is a connection. */
    arrangePins(...args: Parameters<Source["arrangePins"]>): Promise<void> {
        return this.live?.arrangePins(...args) ?? STILL_CONNECTING();
    }

    /** Changes a chat's settings, once there is a connection. */
    organise(...args: Parameters<Source["organise"]>): Promise<void> {
        return this.live?.organise(...args) ?? STILL_CONNECTING();
    }

    /** Sends a message. Throws while there is no queue to put it in, so the draft stays. */
    send(...args: Parameters<Source["send"]>): void {
        if (!this.live) throw notYet();
        this.live.send(...args);
    }

    /** Tries a failed message again. Until there is a connection none are shown. */
    retry(...args: Parameters<Source["retry"]>): void {
        this.live?.retry(...args);
    }

    /** Adds or removes a reaction, once there is a connection. */
    react(...args: Parameters<Source["react"]>): Promise<void> {
        return this.live?.react(...args) ?? STILL_CONNECTING();
    }

    /** Votes in a poll, once there is a connection. */
    vote(...args: Parameters<Source["vote"]>): Promise<void> {
        return this.live?.vote(...args) ?? STILL_CONNECTING();
    }

    /** Deletes a message, once there is a connection. */
    remove(...args: Parameters<Source["remove"]>): Promise<void> {
        return this.live?.remove(...args) ?? STILL_CONNECTING();
    }

    /** Merges chats, once there is a connection. */
    merge(...args: Parameters<Source["merge"]>): Promise<string> {
        return this.live?.merge(...args) ?? STILL_CONNECTING();
    }

    /** Adds a chat to a merged one or takes it out, once there is a connection. */
    regroup(...args: Parameters<Source["regroup"]>): ReturnType<Source["regroup"]> {
        return this.live?.regroup(...args) ?? STILL_CONNECTING();
    }

    /** Puts a chat under a label or takes it out, once there is a connection. */
    label(...args: Parameters<Source["label"]>): Promise<void> {
        return this.live?.label(...args) ?? STILL_CONNECTING();
    }

    /** Splits a merged chat, once there is a connection. */
    split(...args: Parameters<Source["split"]>): ReturnType<Source["split"]> {
        return this.live?.split(...args) ?? STILL_CONNECTING();
    }

    /** Loads a file, once there is a connection. */
    load(...args: Parameters<Source["load"]>): Promise<Blob> {
        return this.live?.load(...args) ?? STILL_CONNECTING();
    }

    /** Waits for the connection, because a picture is asked for only once. */
    async picture(address: string): Promise<Blob> {
        const live =
            this.live ??
            (await new Promise<Source>((resolve) => {
                const stop = this.subscribe(() => {
                    if (!this.live) return;
                    stop();
                    resolve(this.live);
                });
            }));
        return live.picture(address);
    }

    /** Searches messages, once there is a connection. */
    search(...args: Parameters<Source["search"]>): ReturnType<Source["search"]> {
        return this.live?.search(...args) ?? STILL_CONNECTING();
    }

    /** Reads further back for a search, once there is a connection. */
    searchFurther(...args: Parameters<Source["searchFurther"]>): Promise<boolean> {
        return this.live?.searchFurther(...args) ?? STILL_CONNECTING();
    }

    /** Drops a message that wasn't sent. Until there is a connection none are shown. */
    discard(...args: Parameters<Source["discard"]>): void {
        this.live?.discard(...args);
    }
}
