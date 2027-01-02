/**
 * @file Search over the messages that this browser has read. It is held in memory, and saved by whoever owns the index.
 */

import { collect, type ActivityQuery, type Collected } from "./activity.ts";
import { reworded, type About, type Entry, type Narrow } from "./findable.ts";
import { termsOf } from "./query.ts";
import { fold } from "./text.ts";

/** New words for a message, which may not have been read yet. */
export interface Edit {
    chatId: string;
    /** The message it changes. */
    id: string;
    by: string;
    text: string;
    names?: About["names"];
    at: number;
    edit: string;
}

/** An entry together with its words as `fold` makes them, on one line, so that this happens only once. */
interface Kept extends Entry {
    folded: string;
}

/** The most messages that one search returns. */
const MOST = 100;
/** Whether two entries say the same, so nothing has to be saved again. */
const same = (a: Entry, b: Entry) =>
    a.text === b.text &&
    a.at === b.at &&
    a.sender === b.sender &&
    a.until === b.until &&
    a.edit?.id === b.edit?.id &&
    a.by === b.by &&
    a.mine === b.mine &&
    a.kind === b.kind &&
    a.to === b.to &&
    a.thread === b.thread &&
    a.answers === b.answers &&
    a.names === b.names &&
    a.spoils === b.spoils &&
    a.unencrypted === b.unencrypted &&
    a.link === b.link;

/** Every searchable message in memory. Reading through all of them is fast enough, and finds parts of words. */
export class SearchIndex {
    private readonly chats = new Map<string, Map<string, Kept>>();
    /** The newest edit by each person of a message that hasn't been read yet. */
    private readonly edits = new Map<string, Edit>();
    /** Newest first. Made again when it is needed after a change. */
    private order: Kept[] | undefined;
    /** No expiry scan before this time. Removing or replacing an entry can only make the scan early. */
    private nextExpiry = Infinity;
    private gone: Set<string> | undefined = new Set();

    /**
     * Adds a message, or its newer version. Returns whether anything changed. An older version never replaces a newer
     * one.
     */
    put(given: Entry): boolean {
        let chat = this.chats.get(given.chatId);
        const old = chat?.get(given.id);
        const e = this.newest(given, old);
        if (!chat) this.chats.set(e.chatId, (chat = new Map<string, Kept>()));
        if (old && same(old, e)) return false;
        if (e.until !== undefined) this.nextExpiry = Math.min(this.nextExpiry, e.until);
        const folded = fold(e.text).replaceAll(/\s+/g, " ");
        // A message already in search form only needs one copy of its text.
        chat.set(e.id, { ...e, folded: folded === e.text ? e.text : folded });
        this.order = undefined;
        return true;
    }

    /** Gives a message its newest words, since an edit can arrive before the message it changes. */
    private newest(e: Entry, old: Entry | undefined): Entry {
        if (!this.edits.size && !old?.edit) return e;
        const key = keyOf(e.chatId, e.id, e.by ?? "");
        const waiting = this.edits.get(key);
        this.edits.delete(key);
        const at = e.edit?.at ?? -Infinity;
        if (waiting && waiting.at > at) {
            return reworded(e, waiting.text, waiting.names, { id: waiting.edit, at: waiting.at });
        }
        return old?.edit && old.edit.at > at ? reworded(e, old.text, old.names, old.edit) : e;
    }

    /** Gives a message new words, or keeps them until it is read. Returns whether anything changed. */
    edit(x: Edit): boolean {
        if (this.isGone(x.chatId, x.id) || this.isGone(x.chatId, x.edit)) return false;
        const old = this.chats.get(x.chatId)?.get(x.id);
        if (old) {
            if (old.by !== x.by || (old.edit && !isNewer(x, old.edit.at, old.text))) return false;
            return this.put(reworded(plain(old), x.text, x.names, { id: x.edit, at: x.at }));
        }
        const key = keyOf(x.chatId, x.id, x.by);
        const waiting = this.edits.get(key);
        if (waiting && !isNewer(x, waiting.at, waiting.text)) return false;
        this.edits.set(key, x);
        return true;
    }

    /** The edits to save, without their words: their messages may go without this browser seeing it. */
    waiting(): Edit[] {
        return [...this.edits.values()].map((x) => ({ ...x, text: "" }));
    }

    /** Taking back an edit removes its words. The ones before it return once the message is read again. */
    private takeBack(chatId: string, edit: string): boolean {
        let changed = false;
        for (const [key, x] of this.edits) {
            if (x.chatId === chatId && x.edit === edit) changed = this.edits.delete(key) || changed;
        }
        for (const e of this.chats.get(chatId)?.values() ?? []) {
            if (e.edit?.id === edit) return this.drop(chatId, e.id);
        }
        return changed;
    }

    /**
     * Removes a message and the edits that wait for it, or takes back an edit if the id is that of one. Returns whether
     * anything changed.
     */
    remove(chatId: string, id: string): boolean {
        let changed = this.takeBack(chatId, id);
        for (const [key, x] of this.edits) {
            if (x.chatId === chatId && x.id === id) changed = this.edits.delete(key) || changed;
        }
        return this.drop(chatId, id) || changed;
    }

    /** Whether a message was deleted while the saved ones were still loading. */
    private isGone(chatId: string, id: string): boolean {
        return !!this.gone?.has(`${chatId}\n${id}`);
    }

    /** Takes one message out, and remembers that while saved messages are still loading. */
    private drop(chatId: string, id: string): boolean {
        this.gone?.add(`${chatId}\n${id}`);
        const chat = this.chats.get(chatId);
        if (!chat?.delete(id)) return false;
        if (!chat.size) this.chats.delete(chatId);
        this.order = undefined;
        return true;
    }

    /** Drops every message of a chat, and the edits that wait there. Returns whether there were any. */
    forget(chatId: string): boolean {
        let changed = false;
        for (const [key, x] of this.edits) if (x.chatId === chatId) changed = this.edits.delete(key) || changed;
        const chat = this.chats.get(chatId);
        if (!chat) return changed;
        this.chats.delete(chatId);
        this.order = undefined;
        return true;
    }

    /** Adds saved messages and waiting edits once. Whatever arrived while they were loading is newer. */
    restore(entries: Iterable<Entry>, edits: Edit[] = []): void {
        const stays = (e: Entry) => !this.isGone(e.chatId, e.id) && !(e.edit && this.isGone(e.chatId, e.edit.id));
        for (const e of entries) if (!this.chats.get(e.chatId)?.has(e.id) && stays(e)) this.put(e);
        for (const x of edits) this.edit(x);
        this.gone = undefined;
    }

    /** Appends one chat in the form that is saved. A long chat can exceed the argument limit of a spread. */
    in(chatId: string, into: Entry[] = []): Entry[] {
        for (const e of this.chats.get(chatId)?.values() ?? []) into.push(plain(e));
        return into;
    }

    /** The chats that have messages here. */
    chatIds(): string[] {
        return [...this.chats.keys()];
    }

    /** Drops messages whose time is up, and names their chats. */
    expire(now: number): string[] {
        if (now < this.nextExpiry) return [];
        this.nextExpiry = Infinity;
        const changed = new Set<string>();
        for (const [chatId, chat] of this.chats) {
            for (const e of chat.values()) {
                if (e.until === undefined) continue;
                if (e.until > now) this.nextExpiry = Math.min(this.nextExpiry, e.until);
                else if (this.remove(chatId, e.id)) changed.add(chatId);
            }
        }
        return [...changed];
    }

    /**
     * Finds the messages that contain every word and phrase of a query and fit what it is narrowed to, newest first. Without
     * either it finds nothing. `more` means there were too many to return.
     */
    find(
        query: string,
        { chats, narrow = {}, now = Date.now() }: { chats?: ReadonlySet<string>; narrow?: Narrow; now?: number } = {},
    ): { hits: Entry[]; more: boolean } {
        const terms = termsOf(query);
        const hits: Entry[] = [];
        if (!terms.length && !Object.keys(narrow).length) return { hits, more: false };
        const fits = fitting(narrow);
        const isFound = (e: Kept) =>
            (!chats || chats.has(e.chatId)) &&
            fits(e) &&
            (e.until === undefined || e.until > now) &&
            terms.every((w) => e.folded.includes(w));
        for (const e of this.newestFirst()) {
            if (narrow.from !== undefined && e.at < narrow.from) break;
            if (!isFound(e)) continue;
            if (hits.length === MOST) return { hits, more: true };
            hits.push(plain(e));
        }
        return { hits, more: false };
    }

    /** Collects the messages that mention the person or answer theirs, and the threads they have to do with. */
    activity(query: ActivityQuery, now = Date.now()): Collected {
        const find = (chatId: string, id: string) => this.chats.get(chatId)?.get(id);
        const all = collect(this.newestFirst(), find, query, now);
        return {
            ...all,
            items: all.items.map((i) => ({ ...i, entry: plain(i.entry) })),
            threads: all.threads.map(({ first, last, ending, ...t }) => ({
                ...t,
                last: plain(last),
                ...(first ? { first: plain(first) } : {}),
                ...(ending ? { ending: plain(ending) } : {}),
            })),
        };
    }

    /** How many messages can be found, and when the oldest was sent. */
    reach(chats?: ReadonlySet<string>): { count: number; since?: number } {
        const all = this.newestFirst();
        if (!chats) {
            const last = all.at(-1);
            return { count: all.length, ...(last && { since: last.at }) };
        }
        let count = 0;
        for (const id of chats) count += this.chats.get(id)?.size ?? 0;
        const oldest = count && all.findLast((e) => chats.has(e.chatId));
        return { count, ...(oldest ? { since: oldest.at } : {}) };
    }

    /** When the oldest message of each chat was sent. */
    oldest(): Record<string, number> {
        return Object.fromEntries(
            Array.from(this.chats, ([id, chat]) => {
                let at = Infinity;
                for (const e of chat.values()) at = Math.min(at, e.at);
                return [id, at];
            }),
        );
    }

    /** Every message with the newest first. Sorted once, and again only after a change. */
    private newestFirst(): Kept[] {
        if (this.order) return this.order;
        const entries: Kept[] = [];
        for (const chat of this.chats.values()) for (const e of chat.values()) entries.push(e);
        return (this.order = entries.toSorted((a, b) => b.at - a.at));
    }
}

/** Whether an edit is newer than the words kept now. The same edit read again brings back words that weren't saved. */
const isNewer = (x: Edit, at: number, text: string) => x.at > at || (x.at === at && !text && !!x.text);

/** Names a message together with who wrote it, since only the writer can edit it. */
const keyOf = (chatId: string, id: string, by: string) => [chatId, id, by].join("\n");

/** An entry without what is only kept to search faster. */
function plain(kept: Entry): Entry {
    const e: Entry & { folded?: string } = { ...kept };
    delete e.folded;
    return e;
}

/** Tells whether a message fits, apart from its words and the earliest time. Each name is only looked at once. */
function fitting({ sender, mine, kinds, before }: Narrow): (e: Entry) => boolean {
    const names = new Map<string, boolean>();
    const words = fold(sender ?? "")
        .split(/\s+/)
        .filter(Boolean);
    const isFrom = (name: string) => {
        const known = names.get(name);
        if (known !== undefined) return known;
        const folded = fold(name);
        const fits = words.every((w) => folded.includes(w));
        names.set(name, fits);
        return fits;
    };
    return (e) =>
        !e.sticker &&
        (before === undefined || e.at < before) &&
        (mine === undefined || !!e.mine === mine) &&
        (!kinds || kinds.some((k) => (k === "link" ? e.link : e.kind === k))) &&
        (!words.length || isFrom(e.sender));
}

/** Folded text, and for each of its characters the place it came from. */
function foldWithPlaces(text: string): { folded: string; from: number[]; to: number[] } {
    let folded = "";
    const [from, to]: [number[], number[]] = [[], []];
    let at = 0;
    for (const c of text) {
        const f = fold(c);
        from.push(...Array<number>(f.length).fill(at));
        to.push(...Array<number>(f.length).fill(at + c.length));
        folded += f;
        at += c.length;
    }
    return { folded, from, to };
}

/** Where the words and phrases of the query are, in order and without overlaps. */
function matches(text: string, query: string): [number, number][] {
    const { folded, from, to } = foldWithPlaces(text);
    const found: [number, number][] = [];
    for (const w of termsOf(query)) {
        for (let at = folded.indexOf(w); at >= 0; at = folded.indexOf(w, at + w.length)) {
            found.push([from[at] ?? 0, to[at + w.length - 1] ?? text.length]);
        }
    }
    const joined: [number, number][] = [];
    for (const [start, end] of found.toSorted((a, b) => a[0] - b[0])) {
        const last = joined.at(-1);
        if (last && start <= last[1]) last[1] = Math.max(last[1], end);
        else joined.push([start, end]);
    }
    return joined;
}

/** How many characters to show before the first match. */
const BEFORE = 30;
/** How many characters of a message to show in all. */
const LENGTH = 200;

/** A piece of a text, and whether it matches what was searched for. */
export interface Piece {
    text: string;
    hit: boolean;
}

/** The part of a message around the first match, on one line, with the matches marked. */
export function snippet(text: string, query: string): Piece[] {
    const line = text.replaceAll(/\s+/g, " ").trim();
    const found = matches(line, query);
    const first = found[0]?.[0] ?? 0;
    const cut = first > BEFORE * 2 ? first - BEFORE : 0;
    const space = cut ? line.indexOf(" ", cut) : -1;
    const start = space >= 0 && space < first ? space + 1 : cut;
    const end = Math.min(line.length, start + LENGTH);
    const pieces: Piece[] = cut ? [{ text: "…", hit: false }] : [];
    let at = start;
    for (const [a, b] of found) {
        if (a >= end) break;
        if (a > at) pieces.push({ text: line.slice(at, a), hit: false });
        pieces.push({ text: line.slice(a, b), hit: true });
        at = b;
    }
    if (at < end) pieces.push({ text: line.slice(at, end), hit: false });
    if (end < line.length) pieces.push({ text: "…", hit: false });
    return pieces;
}
