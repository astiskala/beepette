/**
 * @file Gives the components what they show: the source, the conversations made from it, and the names of the places
 * they are on.
 */

import { createContext, useCallback, useContext, useMemo, useSyncExternalStore } from "react";
import { inOrder, narrow } from "../domain/filter.ts";
import {
    buildConversations,
    listFor,
    type Conversation,
    type Directory,
    type ListResult,
    type Scope,
} from "../domain/inbox.ts";
import { joinPages } from "../domain/timeline.ts";
import { inShort, inWords } from "../domain/text.ts";
import type { Unsent } from "../domain/unsent.ts";
import type { Chat, Label, Message, Network, Reminder } from "../domain/types.ts";
import type { MessagePage, Source } from "../source/source.ts";
import { draftIds, draftsOf } from "./draftList.ts";
import { listTime } from "./format.ts";
import { useUi } from "./state.ts";

/** Holds the source for the page. Read it with useSource. */
export const SourceContext = createContext<Source | undefined>(undefined);

/** The source that everything on the page reads from and writes to. */
export function useSource(): Source {
    const s = useContext(SourceContext);
    if (!s) throw new Error("No source");
    return s;
}

/** React keeps the subscription until the source itself changes. */
export function useSubscription(source: Pick<Source, "subscribe">) {
    return useCallback((listener: () => void) => source.subscribe(listener), [source]);
}

/** The newest snapshot of the source. Draws again when it changes. */
export function useSnapshot() {
    const s = useSource();
    return useSyncExternalStore(useSubscription(s), () => s.snapshot());
}

/** Stands in for labels that aren't there yet. Always the same list, so that nothing is drawn again for it. */
const NO_LABELS: Label[] = [];
/** Stands in for reminders that aren't there yet, in the same way. */
const NO_REMINDERS: Reminder[] = [];

/** The conversations as the page shows them, with what is needed to look things up. */
export interface Inbox {
    dir: Directory;
    all: Conversation[];
    byId: Map<string, Conversation>;
    /** The networks that have chats, in display order. */
    networks: Network[];
    /** Set in Beeper. */
    labels: Label[];
    /** When to be reminded of a message, by its id. */
    reminders: Map<string, number>;
}

/** Holds the conversations, so that they are worked out once. Read them with useInbox. */
export const InboxContext = createContext<Inbox | undefined>(undefined);

/** Works out the conversations from the snapshot, only when something in it changed. */
export function useBuildInbox(): Inbox {
    const { networks, accounts, chats, merged, labels = NO_LABELS, reminders = NO_REMINDERS } = useSnapshot();
    const dir = useMemo<Directory>(
        () => ({
            networks: new Map(networks.map((n) => [n.id, n])),
            accounts: new Map(accounts.map((a) => [a.id, a])),
        }),
        [networks, accounts],
    );
    return useMemo(() => {
        const all = buildConversations(chats, merged, dir, { labels, reminders });
        const used = new Set(all.flatMap((c) => c.networkIds));
        return {
            dir,
            all,
            byId: new Map(all.map((c) => [c.id, c])),
            networks: networks.filter((n) => used.has(n.id)),
            labels,
            reminders: new Map(reminders.map((r) => [r.messageId, r.at])),
        };
    }, [chats, merged, dir, networks, labels, reminders]);
}

/** The conversations, from anywhere on the page. */
export function useInbox(): Inbox {
    const i = useContext(InboxContext);
    if (!i) throw new Error("No inbox");
    return i;
}

/** One ordering for the list, keyboard shortcuts, menus and bulk actions. */
interface Visible extends ListResult {
    order: Conversation[];
}

/** Shares the sorted list across the whole inbox. */
export const ListContext = createContext<Visible | undefined>(undefined);

/** The conversations in the list that is open now, in order. */
export function useList(): Visible {
    const list = useContext(ListContext);
    if (!list) throw new Error("No list");
    return list;
}

/** Only a filter that the open chat could cease to match needs to follow the selection. */
export function useBuildList(): Visible {
    const { all, labels } = useInbox();
    const view = useUi((s) => s.view);
    const network = useUi((s) => s.network);
    // One deleted in Beeper must not leave the list empty.
    const label = useUi((s) => labels.find((l) => l.id === s.label)?.id);
    const selected = useUi((s) => s.filter.what && s.selected);
    const filter = useUi((s) => s.filter);
    // Only which chats have one matters, and their order, or every key press would build the list again.
    const drafts = useUi((s) => (s.filter.what === "drafts" ? draftIds(s).join("\n") : undefined));
    const list = useMemo(() => listFor(all, view, { network, label }), [all, view, network, label]);
    return useMemo(() => {
        const written = drafts?.split("\n") ?? [];
        const ids = written.flatMap((id) => all.find((c) => draftsOf(c, [id]).length)?.id ?? []);
        const narrowed = filter.who || filter.what ? narrow(list, filter, new Set(ids), selected) : list;
        const shown = drafts === undefined ? narrowed : inOrder(narrowed, ids);
        return { ...shown, order: [...shown.pinned, ...shown.rest] };
    }, [all, list, selected, filter, drafts]);
}

/** Stands in for an outbox with nothing in it. */
const NO_UNSENT: Unsent[] = [];

/** A message in the outbox, with the conversation it is in. That is missing once the chat is gone. */
export interface OutboxRow extends Unsent {
    c: Conversation | undefined;
}

/** The messages that haven't arrived, all of them or those of one network or label. */
export function useOutbox({ network, label }: Scope = {}): OutboxRow[] {
    const { outbox = NO_UNSENT } = useSnapshot();
    const { all, dir } = useInbox();
    return useMemo(() => {
        if (!outbox.length) return [];
        const owners = new Map(all.flatMap((c) => c.chats.map((x) => [x.id, c] as const)));
        return outbox
            .map((u) => ({ ...u, c: owners.get(u.message.chatId) }))
            .filter(
                ({ c, accountId }) =>
                    (!network || dir.accounts.get(accountId)?.networkId === network) &&
                    (!label || c?.labels.includes(label)),
            );
    }, [outbox, all, dir, network, label]);
}

/**
 * Reads the pages of several chats. The list it gives stays the same until one of them changes, as pages keep their
 * identity until then.
 */
function pageReader(s: Source, ids: string[]): () => MessagePage[] {
    let last: MessagePage[] = [];
    return () => {
        const next = ids.map((id) => s.page(id));
        if (next.length !== last.length || next.some((p, i) => p !== last[i])) last = next;
        return last;
    };
}

/** The loaded pages of every chat in a conversation. Draws again when one of them changes. */
function usePages(c: Conversation): { pages: MessagePage[]; ids: string } {
    const s = useSource();
    const ids = c.chats
        .map((x) => x.id)
        .toSorted()
        .join("\n");
    const read = useMemo(() => pageReader(s, ids.split("\n")), [s, ids]);
    return { pages: useSyncExternalStore(useSubscription(s), read), ids };
}

/** The loaded messages of one chat. Draws again when they change. */
export function usePage(chatId: string): MessagePage {
    const s = useSource();
    return useSyncExternalStore(useSubscription(s), () => s.page(chatId));
}

/** Who is writing something now. Without a connection nobody can tell when they stopped. */
export function useTyping(c: Conversation): string[] {
    const { pages } = usePages(c);
    const live = useSnapshot().status.kind === "live";
    return live ? [...new Set(pages.flatMap((p) => p.typing ?? []))] : [];
}

/** One timeline for a conversation, however many chats it holds. */
export function useTimeline(c: Conversation): {
    messages: Message[];
    hasOlder: boolean;
    loading: boolean;
    failed: boolean;
    blank: boolean;
    /** Messages deleted that may not be loaded. */
    gone: string[];
    loadOlder: () => void;
} {
    const s = useSource();
    const { pages, ids } = usePages(c);
    return useMemo(() => {
        const { messages, next, blank } = joinPages(pages);
        return {
            messages,
            hasOlder: next.length > 0,
            blank,
            loading: pages.some((p) => p.loading),
            failed: pages.some((p) => p.failed),
            gone: pages.flatMap((p) => p.gone ?? []),
            loadOlder: () => {
                const list = ids.split("\n");
                for (const id of next.flatMap((i) => list[i] ?? [])) void s.loadOlder(id);
            },
        };
    }, [pages, ids, s]);
}

/** Where a conversation's messages go, all of it and in short. Each place counts once. */
export function placesOf(c: Conversation, dir: Directory): { short: string; full: string } {
    const all = [...new Set(c.chats.map((x) => placeName(x, dir)))];
    return { short: inShort(all), full: inWords(all) };
}

/** Where a member of a merged chat is, with its own name when another member would read the same. */
export function memberName(chat: Chat, c: Conversation, dir: Directory): string {
    const place = placeName(chat, dir);
    return c.chats.some((x) => x.id !== chat.id && placeName(x, dir) === place) ? `${place}, ${chat.name}` : place;
}

/**
 * The members of a merged chat in order of name. In `chats` the latest comes first, so a message would move what is
 * being clicked.
 */
export function membersOf(c: Conversation, dir: Directory): Chat[] {
    const name = (x: Chat) => memberName(x, c, dir);
    return c.chats.toSorted((a, b) => name(a).localeCompare(name(b)) || a.id.localeCompare(b.id));
}

/**
 * Names a member where the person picks a place to send to. It says when it was last used if the name still doesn't
 * settle it.
 */
export function routeName(chat: Chat, c: Conversation, dir: Directory): string {
    const name = memberName(chat, c, dir);
    const same = c.chats.some((x) => x.id !== chat.id && memberName(x, c, dir) === name);
    if (!same) return name;
    return chat.lastActivity ? `${name}, last used ${listTime(chat.lastActivity)}` : `${name}, not used yet`;
}

/** Names one of the person's accounts: "WhatsApp", or "WhatsApp, Work" when they have several there. */
export function accountName(accountId: string, dir: Directory): string {
    const account = dir.accounts.get(accountId);
    const network = dir.networks.get(account?.networkId ?? "");
    if (!account || !network) return "Unknown network";
    const several = [...dir.accounts.values()].filter((a) => a.networkId === network.id).length > 1;
    return several ? `${network.name}, ${account.label}` : network.name;
}

/** The network that a chat is on, and the account there if the person has several. */
export const placeName = (chat: Chat, dir: Directory): string =>
    chat.route.state === "clear" ? accountName(chat.route.accountId, dir) : "Unknown network";
