/** @file Keeps Activity up to date while messages arrive, change or go. */

import { useEffect, useMemo, useState } from "react";
import { create } from "zustand";
import type { Part } from "../domain/activity.ts";
import type { Chat } from "../domain/types.ts";
import type { Scope } from "../domain/inbox.ts";
import type { Activity } from "../source/source.ts";
import { useInbox, useSource, type Inbox } from "./data.ts";
import { wordsOf } from "./notice.ts";

/** How long to collect changes to the index before looking again, in milliseconds. */
const EVERY = 400;
/** The longest time a timer in the browser can wait, in milliseconds. */
const LONGEST = 2 ** 31 - 1;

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

/** Goes up a little after the index was told of something new. */
function useRound(): number {
    const { searchCare } = useSource();
    const [round, setRound] = useState(0);
    useEffect(() => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const stop = searchCare.watch(() => {
            timer ??= setTimeout(() => {
                timer = undefined;
                setRound((n) => n + 1);
            }, EVERY);
        });
        return () => {
            stop();
            clearTimeout(timer);
        };
    }, [searchCare]);
    return round;
}

/** The ids of chats with their numbers of unread messages, as a text, so that it only counts as new when it differs. */
const textOf = (chats: Chat[]) =>
    JSON.stringify(chats.toSorted((a, b) => (a.id < b.id ? -1 : 1)).map((c) => [c.id, c.unread]));

/** What to ask for these chats. */
function queryFor(text: string, part: Part, most: number) {
    const chats = JSON.parse(text) as [string, number][];
    return { chatIds: chats.map(([id]) => id), unread: Object.fromEntries(chats), part, most };
}

/** Counts what is new in Activity for as long as the page is open. Call it once. */
export function useActivityFeed(): void {
    const { searchCare } = useSource();
    const { all } = useInbox();
    const unread = useMemo(() => textOf(all.flatMap((c) => c.chats).filter((c) => c.unread > 0)), [all]);
    const round = useRound();
    useEffect(() => {
        let late = false;
        const show = (fresh: Record<string, number>) => !late && useFresh.setState(fresh, true);
        const query = queryFor(unread, "all", 0);
        if (query.chatIds.length)
            searchCare.activity(query).then(
                ({ fresh }) => show(fresh),
                () => show({}),
            );
        else show({});
        return () => {
            late = true;
        };
    }, [searchCare, unread, round]);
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

/** Activity as it is now, or why it can't be shown. */
export interface ActivityState {
    /** Stays while newer results for the same chats and part are on their way. */
    found: Activity | undefined;
    error: string | undefined;
    chatIds: string[];
}

/** One part of Activity for a network, a label or all chats, with this many messages at most. */
export function useActivity({ network, label }: Scope, part: Part, most: number): ActivityState {
    const { searchCare } = useSource();
    const inbox = useInbox();
    const chats = useMemo(() => textOf(chatsIn(inbox, { network, label })), [inbox, network, label]);
    const chatIds = useMemo(() => queryFor(chats, "all", 0).chatIds, [chats]);
    const place = JSON.stringify([network, label, part]);
    const round = useRound();
    const [expired, setExpired] = useState(0);
    const [answer, setAnswer] = useState<{ place: string; found?: Activity; error?: string }>();
    useEffect(() => {
        let late = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        searchCare.activity(queryFor(chats, part, most)).then(
            (found) => {
                if (late) return;
                setAnswer({ place, found });
                // One that disappears goes at its time, even if nothing else happens.
                const next = Math.min(...found.items.map((i) => i.entry.until ?? Infinity));
                if (next < Infinity)
                    timer = setTimeout(
                        () => setExpired((n) => n + 1),
                        Math.min(LONGEST, Math.max(0, next - Date.now()) + 50),
                    );
            },
            (e: unknown) => !late && setAnswer({ place, error: wordsOf(e, "Couldn't look for activity.") }),
        );
        return () => {
            late = true;
            clearTimeout(timer);
        };
    }, [searchCare, chats, part, most, place, round, expired]);
    const now = answer?.place === place ? answer : undefined;
    return { found: now?.found, error: now?.error, chatIds };
}
