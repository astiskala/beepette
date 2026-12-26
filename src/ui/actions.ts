import { moved } from "../domain/pins.ts";
import type { Conversation } from "../domain/inbox.ts";
import { isUnread } from "../domain/inbox.ts";
import type { Organise, Source } from "../source/source.ts";
import { useUi } from "./state.ts";
import { say, withReason } from "./notice.ts";

type Part = [id: string, change: Organise];

/** Changes to a merged chat apply to each of its members. Beeper also keeps a pin on the merged chat itself. */
const partsOf = (c: Conversation, change: Organise): Part[] => [
    ...c.chats.map((chat): Part => [chat.id, change]),
    ...(c.merged && change.pinned !== undefined ? [[c.id, { pinned: change.pinned }] as Part] : []),
];

/** Says which parts couldn't be saved, and why the first of them couldn't. */
async function apply(source: Source, parts: Part[]): Promise<{ failed: Part[]; why: unknown }> {
    const results = await Promise.allSettled(parts.map(([id, change]) => source.organise(id, change)));
    const failed = parts.filter((_, i) => results[i]?.status === "rejected");
    return { failed, why: results.find((r) => r.status === "rejected")?.reason };
}

/** Tries only the parts that failed again, and only until the person changes something else. */
async function run(source: Source, name: string, parts: Part[], some = false): Promise<void> {
    const { failed, why } = await apply(source, parts);
    if (!failed.length) return;
    const partly = some || failed.length < parts.length;
    const text = partly ? `Only a part of ${name} was changed.` : `Couldn't change ${name}.`;
    const again = () => void run(source, name, failed, partly);
    say(withReason(text, why), { again });
}

/** Changes a conversation's settings on every chat in it. */
function change(source: Source, c: Conversation, what: Organise): void {
    const { toast, set } = useUi.getState();
    if (toast?.again) set({ toast: undefined });
    void run(source, c.name, partsOf(c, what));
}

/** Whether this browser may change anything. */
export const canChange = (source: Source): boolean => source.snapshot().changes === "on";

/** Archives a chat or brings it back, with a way to undo. If it was open it closes, and `next` gets the focus. */
export function archive(source: Source, c: Conversation, next: string | undefined): void {
    const ui = useUi.getState();
    const archived = !c.archived;
    // A pin would keep the chat in the inbox.
    const pin = c.pinOrder === undefined ? {} : { pinned: !archived };
    change(source, c, { archived, ...pin });
    if (ui.selected === c.id) ui.set({ selected: undefined, landing: { id: next } });
    say(archived ? `Archived ${c.name}` : `Moved ${c.name} to the inbox`, {
        undo: () => {
            change(source, c, { archived: !archived, ...(c.pinOrder === undefined ? {} : { pinned: true }) });
            useUi.getState().set({ selected: c.id });
        },
    });
}

/** Archives a chat because of a rule, so nothing is said about it. Resolves with whether all of it was saved. */
export const archiveQuietly = async (source: Source, c: Conversation): Promise<boolean> =>
    !(await apply(source, partsOf(c, { archived: true }))).failed.length;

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

/** Quiet when it fails: the chat simply stays unread. */
export function markRead(source: Source, c: Conversation): void {
    if (isUnread(c) && canChange(source)) void apply(source, partsOf(c, { markedUnread: false }));
}

/** Shows a chat, and remembers what was unread in it to draw the line there. */
const show = (c: Conversation): void => {
    const unread = Object.fromEntries(c.chats.map((x) => [x.id, x.unread]));
    useUi.getState().set({ selected: c.id, target: undefined, unreadAtOpen: { unread, until: c.lastActivity } });
};

/** Opens a chat at its end, which marks it as read. */
export function open(source: Source, c: Conversation): void {
    show(c);
    markRead(source, c);
}

/** Opens a chat at one of its messages. It counts as read once the person gets to its end. */
export function openAt(c: Conversation, target: { chatId: string; id: string }): void {
    if (useUi.getState().selected !== c.id) show(c);
    useUi.getState().set({ target });
}

/** The row to go to once this one leaves the list. */
export function neighbour(order: Conversation[], id: string): string | undefined {
    const i = order.findIndex((c) => c.id === id);
    return i < 0 ? undefined : (order[i + 1] ?? order[i - 1])?.id;
}
