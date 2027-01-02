/**
 * @file What the person can do to a chat from the list, the menus and the keyboard. It shows at once, and a message
 * says when it fails.
 */

import type { Chat, Label } from "../domain/types.ts";
import { moved } from "../domain/pins.ts";
import type { Conversation } from "../domain/inbox.ts";
import { isUnread } from "../domain/inbox.ts";
import { Unseen, type Organise, type Source } from "../source/source.ts";
import { fitsBeside } from "./layout.ts";
import { useUi, type OpenThread, type Target } from "./state.ts";
import { say, withReason } from "./notice.ts";

/** A change to one chat. */
export type Part = [id: string, change: Organise];

/**
 * The changes to make for a conversation. Those to a merged chat apply to each of its members. Beeper also keeps a pin
 * on the merged chat itself.
 */
export const partsOf = (c: Conversation, what: Organise, also?: (chat: Chat) => Organise): Part[] => [
    ...c.chats.map((chat): Part => [chat.id, { ...what, ...also?.(chat) }]),
    ...(c.merged && what.pinned !== undefined ? [[c.id, { pinned: what.pinned }] as Part] : []),
];

/** Makes the changes. Returns those that couldn't be saved, and why the first of them couldn't. */
export async function apply(source: Source, parts: Part[]): Promise<{ failed: Part[]; why: unknown }> {
    const results = await Promise.allSettled(parts.map(([id, what]) => source.organise(id, what)));
    const failed = parts.filter((_, i) => results[i]?.status === "rejected");
    return { failed, why: results.find((r) => r.status === "rejected")?.reason };
}

/**
 * Makes the changes, and says so if some fail. Trying again repeats only those, and is offered until the person changes
 * something else.
 */
async function run(source: Source, name: string, parts: Part[], some = false): Promise<void> {
    const { failed, why } = await apply(source, parts);
    if (!failed.length) return;
    const partly = some || failed.length < parts.length;
    const text = partly ? `Only a part of ${name} was changed.` : `Couldn't change ${name}.`;
    const again = () => void run(source, name, failed, partly);
    say(withReason(text, why), { again });
}

/** Changes a conversation's settings on every chat in it. `also` adds to that for some of them. */
function change(source: Source, c: Conversation, what: Organise, also?: (chat: Chat) => Organise): void {
    changeParts(source, c, partsOf(c, what, also));
}

/** Makes these changes to a conversation. What failed before can no longer be tried again. */
function changeParts(source: Source, c: Conversation, parts: Part[]): void {
    const { toast, set } = useUi.getState();
    if (toast?.again) set({ toast: undefined });
    void run(source, c.name, parts);
}

/** Whether this browser may change anything. */
export const canChange = (source: Source): boolean => source.snapshot().changes === "on";

/** Whether one chat of a conversation has something new, or was marked as unread. */
const unreadIn = (chat: Chat): boolean => chat.unread > 0 || chat.markedUnread;

/** What archives a chat or brings it back, and what undoes that. */
export function archiveParts(c: Conversation, archived: boolean): { parts: Part[]; back: Part[] } {
    // A pin would keep the chat in the inbox.
    const pin = c.pinOrder === undefined ? {} : { pinned: !archived };
    const pinned = c.pinOrder === undefined ? {} : { pinned: true };
    const reads = archived && useUi.getState().readOnArchive;
    /** Only the chats that were unread change, so that undoing it doesn't mark others. */
    const read = (on: boolean) => (chat: Chat) => (reads && unreadIn(chat) ? { markedUnread: !on } : {});
    return {
        parts: partsOf(c, { archived, ...pin }, read(true)),
        back: partsOf(c, { archived: !archived, ...pinned }, read(false)),
    };
}

/** Archives a chat or brings it back, with a way to undo. If it was open it closes, and `next` gets the focus. */
export function archive(source: Source, c: Conversation, next: string | undefined): void {
    const ui = useUi.getState();
    const archived = !c.archived;
    const { parts, back } = archiveParts(c, archived);
    changeParts(source, c, parts);
    if (ui.selected === c.id) ui.set({ selected: undefined, landing: { id: next } });
    say(archived ? `Archived ${c.name}` : `Moved ${c.name} to the inbox`, {
        undo: () => {
            changeParts(source, c, back);
            useUi.getState().set({ selected: c.id });
        },
    });
}

/** Pins a chat above the list, or takes it down. */
export const togglePin = (source: Source, c: Conversation): void =>
    change(source, c, { pinned: c.pinOrder === undefined });
/** Moves a pinned chat to another place among the pins that show. */
export function movePin(source: Source, pins: Conversation[], c: Conversation, to: number): void {
    const ids = pins.map((p) => p.id);
    source
        .arrangePins(moved(ids, c.id, to))
        .catch((e: unknown) =>
            say(withReason("Couldn't move the pin.", e), { again: () => movePin(source, pins, c, to) }),
        );
}
/** Marks a chat as unread, or as read. */
export const toggleUnread = (source: Source, c: Conversation): void =>
    change(source, c, { markedUnread: !isUnread(c) });
/** Moves a chat to low priority, or back to the inbox. */
export const toggleLow = (source: Source, c: Conversation): void => change(source, c, { lowPriority: !c.lowPriority });

/** Mutes a chat, or lifts that. */
export const toggleMute = (source: Source, c: Conversation): void => change(source, c, { muted: !c.muted });

/**
 * Puts a conversation under a label or takes it out. A merged chat may be there as itself or through its chats, and all
 * of those links go, also when one that was removed doesn't show yet.
 */
export async function toggleLabel(source: Source, c: Conversation, label: Label): Promise<void> {
    const ids = new Set([c.id, ...c.chats.map((x) => x.id)]);
    const inside = [...ids].filter((id) => label.chatIds.includes(id));
    let unseen: Unseen | undefined;
    for (const id of inside.length ? inside : [c.id]) {
        try {
            await source.label(label.id, id, !inside.length);
        } catch (e) {
            if (!(e instanceof Unseen)) throw e;
            unseen = e;
        }
    }
    if (unseen) say(unseen.message);
}

/** Marks a chat as read. Quiet when it fails: the chat simply stays unread. */
export function markRead(source: Source, c: Conversation): void {
    if (isUnread(c) && canChange(source)) void apply(source, partsOf(c, { markedUnread: false }));
}

/** Goes to a message in the open chat. A thread or anything else that lies on top of it makes way. */
export const goTo = (target: Target): void =>
    useUi.setState({ target, jump: undefined, ...(fitsBeside() ? {} : { thread: undefined }) });

/** Remembers what is unread in a chat now, to draw the "New messages" line there. */
export const noteUnread = (c: Conversation, count = (chat: Chat): number => chat.unread): void =>
    useUi.setState({
        unreadAtOpen: { unread: Object.fromEntries(c.chats.map((x) => [x.id, count(x)])), until: c.lastActivity },
    });

/** Shows a chat, at a message if there is one, and remembers what was unread in it to draw the line there. */
export const show = (c: Conversation, target?: Target): void => {
    const ui = useUi.getState();
    // Within the open chat, the line stays where it is.
    if (target && ui.selected === c.id) {
        goTo(target);
        return;
    }
    noteUnread(c);
    ui.set({ selected: c.id, target, jump: undefined, thread: undefined });
};

/** Opens a chat at its end, which marks it as read. */
export function open(source: Source, c: Conversation): void {
    show(c);
    markRead(source, c);
}

/** Opens a chat at one of its messages. It counts as read once the person gets to its end. */
export const openAt = (c: Conversation, target: Target): void => show(c, target);

/** Opens a chat with one of its threads, at a reply in it. */
export function openThreadAt(c: Conversation, thread: OpenThread): void {
    show(c, { chatId: thread.chatId, id: thread.from });
    useUi.setState({ thread });
}

/** The row to go to once this one leaves the list. */
export function neighbour(order: Conversation[], id: string): string | undefined {
    const i = order.findIndex((c) => c.id === id);
    return i < 0 ? undefined : (order[i + 1] ?? order[i - 1])?.id;
}

/** Shows a chat, or the merged chat it is part of. */
export function openDirect(source: Source, all: Conversation[], chatId: string): void {
    const c = all.find((x) => x.chats.some((chat) => chat.id === chatId));
    if (c) open(source, c);
    // One that was just made is drawn a moment later.
    else useUi.getState().set({ selected: chatId, thread: undefined });
}

/** Opens the chat that `start` finds or makes, unless the person has gone elsewhere meanwhile. */
export async function startWith(source: Source, all: Conversation[], name: string, start: () => Promise<string>) {
    const { selected } = useUi.getState();
    say(`Starting a chat with ${name}`, { busy: true });
    try {
        const id = await start();
        // The person may have gone on to something else meanwhile.
        if (useUi.getState().selected !== selected) say(`The chat with ${name} is ready.`);
        else {
            openDirect(source, all, id);
            useUi.setState({ toast: undefined });
        }
    } catch (e) {
        // One that was made, but isn't here yet, hasn't failed.
        say(e instanceof Unseen ? e.message : withReason(`Couldn't start a chat with ${name}.`, e));
    }
}

/** Opens a chat with someone from a group. */
export const startDirect = (source: Source, all: Conversation[], from: Chat, personId: string, name: string) =>
    startWith(source, all, name, () => source.startChat(from.id, personId));
