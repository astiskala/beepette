/** @file Keeps Activity up to date while messages arrive, change or go. */

import { omit } from "es-toolkit";
import { useCallback, useEffect, useMemo } from "react";
import { create } from "zustand";
import type { ActivityRequest, Collected, Part } from "../domain/activity.ts";
import type { Entry } from "../domain/findable.ts";
import type { ListedThread } from "../domain/threadList.ts";
import type { Chat } from "../domain/types.ts";
import type { Scope } from "../domain/inbox.ts";
import type { Activity } from "../source/source.ts";
import { useInbox, useSource, type Inbox } from "./data.ts";
import { useIndexed } from "./useIndexed.ts";

/** How many messages are new in Activity, by chat. Kept in memory only. */
const useFresh = create<Record<string, number>>()(() => ({}));

/** The network a chat is on, if that is clear. */
const networkOf = ({ route }: Chat, { dir }: Inbox) =>
    route.state === "clear" ? dir.accounts.get(route.accountId)?.networkId : undefined;

/** The chats of one network or label, or all of them. A merged chat only counts with those of its chats that fit. */
const chatsIn = (inbox: Inbox, { network, label }: Scope): Chat[] =>
    inbox.all
        .filter((c) => !label || c.labels.includes(label))
        .flatMap((c) => c.chats)
        .filter((x) => !network || networkOf(x, inbox) === network);

/** The ids of chats with their numbers of unread messages, as a text, so that it only counts as new when it differs. */
const textOf = (chats: Chat[]) =>
    JSON.stringify(chats.toSorted((a, b) => (a.id < b.id ? -1 : 1)).map((c) => [c.id, c.unread]));

/** What to ask for these chats. */
function queryFor(text: string, part: Part, most: number, everyThread = false): ActivityRequest {
    const chats = JSON.parse(text) as [string, number][];
    const unread = chats.flatMap(([id, count]) => (count > 0 ? id : []));
    return { chatIds: chats.map(([id]) => id), unread, part, most, everyThread };
}

/** Counts name no message. */
const none = () => [];
/** The messages in what was collected. */
const entriesIn = ({ items, threads }: Collected) => [
    ...items.map((i) => i.entry),
    ...threads.flatMap(({ first, last, ending }) => [last, ...(first ? [first] : []), ...(ending ? [ending] : [])]),
];

/** Counts what is new in Activity for as long as the page is open. Call it once. */
export function useActivityFeed(): void {
    const { searchCare } = useSource();
    const { all } = useInbox();
    const unread = useMemo(() => textOf(all.flatMap((c) => c.chats).filter((c) => c.unread > 0)), [all]);
    const ask = useCallback(async () => {
        const query = queryFor(unread, "all", 0);
        return query.chatIds.length ? searchCare.activity(query) : undefined;
    }, [searchCare, unread]);
    const { answer } = useIndexed({ ask, about: "new", entriesIn: none, failed: "" });
    useEffect(() => useFresh.setState(answer?.fresh ?? {}, true), [answer]);
}

/** How many messages in Activity are new, in all chats or those of one network or label. */
export function useNewActivity(scope: Scope): number {
    const fresh = useFresh();
    const inbox = useInbox();
    const { network, label } = scope;
    return useMemo(() => {
        if (!Object.keys(fresh).length) return 0;
        return chatsIn(inbox, { network, label }).reduce((n, c) => n + (fresh[c.id] ?? 0), 0);
    }, [fresh, inbox, network, label]);
}

/** A thread without its first message, once that has disappeared. */
function forgetting(t: ListedThread, lasts: (e: Entry) => boolean): ListedThread {
    if (!t.first || lasts(t.first)) return t;
    return omit(t, ["first"]);
}

/** Activity as it is now, or why it can't be shown. */
export interface ActivityState {
    /** Stays while newer results for the same chats and part are on their way. */
    found: Activity | undefined;
    error: string | undefined;
    chatIds: string[];
}

/** One part of Activity for a network, a label or all chats, with this many messages at most. */
export function useActivity({ network, label }: Scope, part: Part, most: number, everyThread = false): ActivityState {
    const { searchCare } = useSource();
    const inbox = useInbox();
    const chats = useMemo(() => textOf(chatsIn(inbox, { network, label })), [inbox, network, label]);
    const chatIds = useMemo(() => queryFor(chats, "all", 0).chatIds, [chats]);
    const ask = useCallback(
        () => searchCare.activity(queryFor(chats, part, most, everyThread)),
        [searchCare, chats, part, most, everyThread],
    );
    const { answer, error, lasts } = useIndexed({
        ask,
        about: JSON.stringify([network, label, part, everyThread]),
        entriesIn,
        failed: "Couldn't look for activity.",
    });
    const found = answer && {
        ...answer,
        items: answer.items.filter((i) => lasts(i.entry)),
        threads: answer.threads.filter((t) => lasts(t.last)).map((t) => forgetting(t, lasts)),
    };
    return { found, error, chatIds };
}
