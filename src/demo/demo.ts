import { directWith } from "../domain/direct.ts";
import { previewOf } from "../domain/preview.ts";
import { hueOf } from "../domain/text.ts";
import type { Chat, ChatTimer, Message, Route } from "../domain/types.ts";
import type { Draft, Found, GroupChange, MessagePage, Organise, Part, Snapshot, Source } from "../source/source.ts";
import { NETWORKS, ACCOUNTS, CARD, FULL, MIN, history, HOUR, PAGE, ME, people, faceOf, marks } from "./invented.ts";
import { drawing, portrait, tone } from "./media.ts";
import * as changes from "./changes.ts";
import { writers, type Add } from "./adding.ts";
import { invent } from "./chats.ts";
import { olderChats } from "./older.ts";
import { DemoSearch } from "./search.ts";
import { startersIn } from "./starting.ts";
import { pretend } from "./states.ts";
import { DemoOutbox } from "./unsent.ts";

/** A source with invented people and chats, to try the app without an account. Nothing leaves the browser. */
export class DemoSource implements Source {
    private readonly listeners = new Set<() => void>();
    private snap: Snapshot;
    private readonly all = new Map<string, Message[]>();
    readonly searchCare = new DemoSearch(this.all, (id) => this.snap.chats.find((c) => c.id === id)?.unread ?? 0);
    private readonly outbox = new DemoOutbox();
    private readonly shown = new Map<string, number>();
    private readonly pages = new Map<string, MessagePage>();
    private next = 0;
    private readonly files = new Map<string, Blob>();

    constructor(
        private readonly now = Date.now(),
        archivedCount = 1000,
        state?: string,
    ) {
        const chats: Chat[] = [];
        const add: Add = (id, name, accountId, minutesAgo, lines, extra = {}) => {
            const route: Route = typeof accountId === "string" ? { state: "clear", accountId } : accountId;
            const last = now - minutesAgo * MIN;
            const messages = lines.map(([sender, body, before = 0], i): Message => ({
                id: `${id}-${i}`,
                chatId: id,
                senderId: sender,
                senderName: sender === ME ? "You" : sender,
                ...(sender === ME ? {} : { senderPicture: faceOf(sender) }),
                mine: sender === ME,
                at: last - before * MIN,
                ...(sender === ME ? { delivery: "delivered" as const } : {}),
                ...(typeof body === "string"
                    ? { body: { kind: "text", text: body } }
                    : { body: { kind: "text", text: "" }, ...body }),
            }));
            const names = writers(lines, name);
            // Someone who sent a request hasn't been written with before.
            const older = history(id, names, (messages[0]?.at ?? last) - 3 * HOUR, extra.aside === "request" ? 0 : 90);
            this.all.set(id, [...older, ...messages]);
            const final = messages.at(-1);
            chats.push({
                id,
                name,
                ...(names.length > 1 ? {} : { picture: faceOf(name) }),
                group: names.length > 1,
                route,
                participants: people(...names),
                capabilities: FULL,
                archived: false,
                lowPriority: false,
                muted: false,
                unread: 0,
                markedUnread: false,
                mentions: 0,
                lastActivity: last,
                lastMessage: final ? { at: final.at, mine: final.mine } : "none",
                preview: final ? previewOf(final, names.length > 1) : "",
                ...extra,
            });
        };

        invent(add, now);
        chats.push(...olderChats(now, archivedCount));
        for (const c of chats) this.outbox.read(c, this.all.get(c.id));
        this.snap = {
            networks: NETWORKS,
            accounts: ACCOUNTS,
            chats: chats.map((c) => changes.followed(c, this.all.get(c.id)?.at(-1))),
            merged: [{ id: "merged-nadia", name: "Nadia Haddad", chatIds: ["nadia-wa", "nadia-si"] }],
            ...marks(now),
            ...pretend(state),
            outbox: this.outbox.list(),
        };
    }

    /** Tells everyone who listens that something changed. */
    private emit(): void {
        this.snap = { ...this.snap, outbox: this.outbox.list() };
        this.listeners.forEach((l) => l());
        this.searchCare.changed();
    }

    /** Replaces what is shown. */
    private show(snap: Snapshot): Promise<void> {
        this.snap = snap;
        this.emit();
        return Promise.resolve();
    }

    /** Replaces one chat with a changed copy of it. */
    private change(id: string, f: (c: Chat) => Chat): void {
        this.snap = { ...this.snap, chats: this.snap.chats.map((c) => (c.id === id ? f(c) : c)) };
        this.emit();
    }

    /** Calls back after every change. Returns a way to stop that. */
    subscribe(l: () => void): () => void {
        this.listeners.add(l);
        return () => void this.listeners.delete(l);
    }

    /** The invented chats and accounts as they are now. */
    snapshot(): Snapshot {
        return this.snap;
    }

    /** The loaded messages of one chat. A chat from the archive gets its history the first time. */
    page(id: string): MessagePage {
        const cached = this.pages.get(id);
        if (cached) return cached;
        let list = this.all.get(id);
        if (!list) {
            const chat = this.snap.chats.find((c) => c.id === id);
            if (!chat) return { messages: [], hasOlder: false, loading: false };
            const last: Message = {
                id: `${id}-last`,
                chatId: id,
                senderId: chat.name,
                senderName: chat.name,
                mine: false,
                at: chat.lastActivity,
                body: { kind: "text", text: chat.preview },
            };
            this.all.set(id, (list = [...history(id, [chat.name], chat.lastActivity - HOUR, 60), last]));
        }
        const n = this.shown.get(id) ?? PAGE;
        const typing = id === "studio" ? { typing: ["Greta Novak"] } : {};
        const page = { messages: list.slice(-n), hasOlder: list.length > n, loading: false, ...typing };
        this.pages.set(id, page);
        return page;
    }

    /** Pretends to load older messages, with a short wait as from a real server. */
    async loadOlder(id: string): Promise<void> {
        const page = this.page(id);
        if (!page.hasOlder || page.loading) return;
        this.pages.set(id, { ...page, loading: true });
        this.emit();
        await new Promise((r) => setTimeout(r, 250));
        this.shown.set(id, (this.shown.get(id) ?? PAGE) + PAGE);
        this.pages.delete(id);
        this.emit();
    }

    /** Opens a chat with one member of a group, and makes it if there is none yet. */
    startChat(chatId: string, personId: string): Promise<string> {
        const from = this.snap.chats.find((c) => c.id === chatId);
        const person = from?.participants.find((p) => p.id === personId);
        if (!from || !person) return Promise.reject(new Error("They aren't in this chat any more."));
        const old = directWith(this.snap.chats, from, personId);
        if (old) return Promise.resolve(old.id);
        return Promise.resolve(this.add((n) => changes.direct(`direct-${n}`, from, person)));
    }

    /** Adds a new chat, made with a number that no other has, and returns its id. */
    private readonly add = (make: (n: number) => Chat): string => {
        const chat = make(this.next++);
        this.all.set(chat.id, []);
        this.snap = { ...this.snap, chats: [chat, ...this.snap.chats] };
        this.emit();
        return chat.id;
    };

    /** The invented accounts where new chats can be started. */
    readonly starters = () => Promise.resolve(startersIn({ chats: () => this.snap.chats, add: this.add }));

    /** Merges chats into one, and returns the id of that. */
    merge(name: string, chatIds: string[]): Promise<string> {
        const id = `merged-${this.next++}`;
        this.setMerged([...this.snap.merged, { id, name, chatIds }]);
        return Promise.resolve(id);
    }

    /** Adds a chat to a merged one or takes it out. Returns a way to undo that. */
    regroup(mergedId: string, chatId: string, inside: boolean): Promise<() => Promise<void>> {
        this.setMerged(this.snap.merged.map(changes.linked(mergedId, chatId, inside)));
        return Promise.resolve(() => this.regroup(mergedId, chatId, !inside).then(() => undefined));
    }

    /** Puts a chat under a label or takes it out. */
    label(labelId: string, chatId: string, on: boolean): Promise<void> {
        return this.show(changes.labelled(this.snap, labelId, chatId, on));
    }

    /** Splits a merged chat. Returns a way to put it back together. */
    split(mergedId: string): Promise<() => Promise<string>> {
        const old = this.snap.merged.find((m) => m.id === mergedId);
        this.setMerged(this.snap.merged.filter((m) => m.id !== mergedId));
        return Promise.resolve(() => this.merge(old?.name ?? "", old?.chatIds ?? []));
    }

    private readonly attempts = new Map<string, object>();

    /** Replaces the list of merged chats. */
    private setMerged(merged: Snapshot["merged"]): void {
        this.snap = { ...this.snap, merged };
        this.emit();
    }

    /** Puts these pinned chats in this order. */
    arrangePins(ids: string[]): Promise<void> {
        return this.show(changes.arranged(this.snap, ids));
    }

    /** Changes a chat's settings, such as whether it is pinned or archived. */
    organise(id: string, { pinned, ...rest }: Organise): Promise<void> {
        this.change(id, ({ pinOrder, ...c }) => {
            const next: Chat = { ...c, ...rest };
            if (rest.markedUnread === false) Object.assign(next, { unread: 0, mentions: 0 });
            if (pinned ?? pinOrder !== undefined) {
                next.pinOrder = pinOrder ?? Math.max(0, ...this.snap.chats.map((x) => x.pinOrder ?? 0)) + 1;
                if (pinned) next.archived = false;
            }
            if (rest.archived) delete next.pinOrder;
            return next;
        });
        return Promise.resolve();
    }

    /** Adds a new message, or the new words of an edited one, and pretends that it is on its way. */
    send(id: string, draft: Draft): void {
        const { text, rich, edits, file, poll, spot } = draft;
        const words = { text, ...(rich ? { rich } : {}) };
        if (edits) {
            this.put({ ...edits, body: { kind: "text", ...words }, edited: true, delivery: "delivered" });
            this.emit();
            return;
        }
        const at = Math.max(Date.now(), this.now);
        const caption = text ? { caption: text, ...(rich ? { rich } : {}) } : {};
        const bodyFor = (): Message["body"] => {
            if (poll) return changes.asked(text, poll);
            if (spot) return { kind: "location", text, at: spot };
            return file ? { ...file.info, ...caption } : { kind: "text", ...words };
        };
        const message: Message = {
            id: `local-${this.next++}`,
            chatId: id,
            senderId: ME,
            senderName: "You",
            mine: true,
            at,
            body: bodyFor(),
            delivery: "sending",
            ...changes.related(draft),
        };
        if (file) this.files.set(message.id, file.data);
        this.page(id);
        this.put(message);
        this.change(id, (c) => ({
            ...c,
            lastActivity: at,
            lastMessage: { at, mine: true },
            preview: previewOf(message, false),
            archived: false,
            unread: 0,
            markedUnread: false,
        }));
        this.progress(message);
    }

    /** Gives the file of a message, or a drawing in its place. */
    load(m: Message, part: Part): Promise<Blob> {
        if (typeof part === "object") return drawing();
        const file = this.files.get(m.id);
        if (file) return Promise.resolve(file);
        if (m.body.kind === "image" || m.body.kind === "sticker") return drawing();
        const card = "mime" in m.body && m.body.mime === "text/vcard";
        return Promise.resolve(
            m.body.kind === "voice" ? tone(m.body.seconds ?? 1) : new Blob([card ? CARD : "An invented file"]),
        );
    }

    /** Some people have no picture, as in real life. */
    picture(address: string): Promise<Blob> {
        return hueOf(address) % 3 ? portrait(hueOf(address)) : Promise.reject(new Error("No picture"));
    }

    /** Searches the invented messages. */
    search(...args: Parameters<Source["search"]>): Promise<Found> {
        return Promise.resolve(this.searchCare.find(...args));
    }

    /** Finds no more to read. The demo searches the messages it has made up so far. */
    searchFurther(): Promise<boolean> {
        return Promise.resolve(false);
    }

    /** Adds the person's reaction to a message, or takes it back. */
    react(id: string, messageId: string, key: string, on: boolean): Promise<void> {
        const m = this.find(id, messageId);
        if (!m) return Promise.resolve();
        this.put(changes.reacted(m, key, on));
        this.emit();
        return Promise.resolve();
    }

    /** Counts the person's vote in a poll, in place of an earlier one. */
    vote(id: string, messageId: string, answers: string[]): Promise<void> {
        const m = this.find(id, messageId);
        if (m?.body.kind !== "poll") return Promise.resolve();
        this.put({ ...m, body: changes.voted(m.body, answers) });
        this.emit();
        return Promise.resolve();
    }

    /** Does nothing, as there is nobody to tell. */
    typing(): void {
        // There is nobody to tell.
    }

    /** Moves a message request to the inbox. */
    accept(id: string): Promise<void> {
        this.change(id, (c) => {
            const next = { ...c };
            delete next.aside;
            return next;
        });
        return Promise.resolve();
    }

    /** Sets when new messages disappear, or stops that. */
    setTimer(id: string, timer: ChatTimer | undefined): Promise<void> {
        this.change(id, (c) => {
            const next = { ...c, ...(timer ? { timer } : {}) };
            if (!timer) delete next.timer;
            return next;
        });
        return Promise.resolve();
    }

    /** Changes a group's name or description. */
    editGroup(id: string, change: GroupChange): Promise<void> {
        this.change(id, (c) => ({ ...c, ...change }));
        return Promise.resolve();
    }

    /** Adds someone to a group or takes them out. */
    setMember(id: string, personId: string, inside: boolean): Promise<void> {
        return this.show(changes.withMember(this.snap, id, personId, inside));
    }

    /** Takes a chat away. */
    deleteChat(id: string): Promise<void> {
        return this.show({ ...this.snap, chats: this.snap.chats.filter((c) => c.id !== id) });
    }

    /** Leaves a note that the message was deleted, in its place. */
    remove(id: string, messageId: string): Promise<void> {
        const m = this.find(id, messageId);
        if (m) this.put({ ...m, body: { kind: "deleted" }, reactions: [] });
        this.emit();
        return Promise.resolve();
    }

    /** Looks up one message. */
    private readonly find = (id: string, messageId: string) => this.all.get(id)?.find((m) => m.id === messageId);

    /** Adds a message to its chat, or replaces the version that is there. */
    private put(m: Message): void {
        const list = this.all.get(m.chatId) ?? [];
        const known = list.some((x) => x.id === m.id);
        this.keep(m.chatId, known ? list.map((x) => (x.id === m.id ? m : x)) : [...list, m]);
    }

    /** Replaces the messages of a chat. */
    private keep(id: string, messages: Message[]): void {
        const chats = this.snap.chats.map((c) => (c.id === id ? changes.followed(c, messages.at(-1)) : c));
        this.snap = { ...this.snap, chats };
        this.all.set(id, messages);
        this.pages.delete(id);
        this.outbox.read(
            this.snap.chats.find((c) => c.id === id),
            messages,
        );
    }

    /** Shows a change to a chat's messages, and sends the next one if those before it are settled. */
    private goOn(id: string): void {
        this.emit();
        const next = this.outbox.next(id);
        if (next) this.retry(id, next);
    }

    /** Lets a sent message pretend to arrive, step by step. A newer attempt ends an older one. */
    private progress(sent: Message): void {
        const attempt = {};
        this.attempts.set(sent.id, attempt);
        for (const [i, delivery] of (["sent", "delivered"] as const).entries()) {
            setTimeout(
                () => {
                    // It may have been changed, deleted or tried again since.
                    const now = this.find(sent.chatId, sent.id);
                    if (!now || now.body.kind === "deleted" || this.attempts.get(sent.id) !== attempt) return;
                    this.put({ ...now, delivery });
                    this.goOn(sent.chatId);
                },
                500 + i * 900,
            );
        }
    }

    /** Tries a message that failed once more. */
    retry(id: string, queuedId: string): void {
        const message = this.all.get(id)?.find((m) => m.queuedId === queuedId);
        if (!message) return;
        this.put({ ...message, delivery: "sending" });
        this.emit();
        this.progress(message);
    }

    /** Drops a message that wasn't sent. */
    discard(id: string, queuedId: string): void {
        this.keep(id, this.all.get(id)?.filter((m) => m.queuedId !== queuedId) ?? []);
        this.goOn(id);
    }
}
