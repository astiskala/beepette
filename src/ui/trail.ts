/**
 * @file Remembers which chats and messages the person went to, so that the browser's own Back and Forward lead through
 * them. The browser's history is stored unencrypted, so it only gets a number for each place. What the number stands for
 * lives in memory only. Signing out and locking load a fresh page, which empties it.
 */

import { useEffect, useLayoutEffect, useRef } from "react";
import { create } from "zustand";
import type { Conversation } from "../domain/inbox.ts";
import { show } from "./actions.ts";
import type { Inbox } from "./data.ts";
import { useUi, type Target, type UiState } from "./state.ts";
import { useTouch } from "./touch.ts";

/** A place that the person went to. */
interface Place {
    /** Counts up from the first place of this tab, also through a reload. */
    n: number;
    /** Undefined where no chat was open yet. */
    convo: string | undefined;
    /** The message that led there, such as a search result. */
    target?: Target;
    /** Where they were reading when they left. Missing until the messages have moved. */
    spot?: Target;
    results?: UiState["results"];
    /** The thread that was open beside the messages. */
    thread?: UiState["thread"];
    /** They came from another place, without the list of chats in between. */
    within: boolean;
}

/** The places in order, and which of them the person is at or was at last. */
interface Trail {
    places: Place[];
    at: number;
}

/** How many places to remember. Browsers keep fewer steps than that. */
const MOST = 100;

/** The place that an entry of the browser's history stands for. The first one has no number. */
const numberIn = (state: unknown): number =>
    state && typeof state === "object" && "place" in state && typeof state.place === "number" ? state.place : 0;

const useTrail = create<Trail>()(() => ({
    places: [{ n: numberIn(history.state), convo: undefined, within: false }],
    at: 0,
}));

/** Set while going back or forward, which adds no place. */
let going = false;

/** Whether each place gets an entry in the browser's history. By touch, `back.ts` looks after that. */
let entries = false;

/** The number of the entry that the browser stands at. */
let stood = numberIn(history.state);

/** Changes the place that the person is at. */
function amend(change: Partial<Place>): void {
    const { places, at } = useTrail.getState();
    useTrail.setState({ places: places.map((p, i) => (i === at ? { ...p, ...change } : p)) });
}

/** Where the messages of the open chat stand now, until the person leaves. */
let reading: Target | undefined;

/** Takes note of where the person reads in the open chat. */
export const noteSpot = (spot: Target): void => {
    reading = spot;
};

/** Keeps where the person was reading. */
function leave(): void {
    if (reading) amend({ spot: reading });
    reading = undefined;
}

/** Keeps what goes with the open chat at this place: the thread and the search that led there. */
function noteBeside(now: UiState, before: UiState, opened: boolean): void {
    // Opening another chat closes the thread, but the place where it was open keeps it.
    if (now.thread !== before.thread && !opened) amend({ thread: now.thread });
    const { results } = now;
    if (results !== before.results && (!results || results.convo === now.selected)) amend({ results });
}

/** Adds the place the person came to, and drops those that going forward led to. */
function arrive(convo: string, within: boolean, target: Target | undefined): void {
    const { places, at } = useTrail.getState();
    // Closed and opened again, it is still the same place.
    if (!target && places[at]?.convo === convo) {
        amend({ within: false });
        return;
    }
    const place: Place = { n: (places[at]?.n ?? 0) + 1, convo, within, ...(target ? { target } : {}) };
    const next = [...places.slice(0, at + 1), place].slice(-MOST);
    useTrail.setState({ places: next, at: next.length - 1 });
    if (entries) history.pushState({ place: (stood = place.n) }, "");
}

// Watching the state covers every way to a chat: the list, the keys, a search, a quote, a notification or a merge.
useUi.subscribe((now, before) => {
    if (going) return;
    const opened = now.selected !== before.selected;
    const jumped = now.target !== before.target ? now.target : undefined;
    if (before.selected !== undefined && (opened || jumped)) leave();
    if (now.selected !== undefined && (opened || jumped)) arrive(now.selected, before.selected !== undefined, jumped);
    noteBeside(now, before, opened);
});

/** Finds the conversation of a place. A chat that was merged since is found in the merged one. */
const ownerOf = ({ byId, all }: Inbox, id: string | undefined): Conversation | undefined =>
    id === undefined ? undefined : (byId.get(id) ?? all.find((c) => c.chats.some((x) => x.id === id)));

/**
 * Goes to a place, as a click on its chat would. What is written and where it goes belong to each chat, so they stay as
 * they are. It marks nothing as read by itself.
 */
function goTo(at: number, place: Place, c: Conversation | undefined): void {
    const { selected } = useUi.getState();
    going = true;
    try {
        if (selected !== undefined) leave();
        useTrail.setState({ at });
        if (!c) {
            useUi.setState({ selected: undefined, target: undefined });
            return;
        }
        // A chat opens at its end by itself.
        const spot = place.spot?.end && selected !== c.id ? undefined : (place.spot ?? place.target);
        show(c, spot && { ...spot });
        if (place.thread && c.chats.some((x) => x.id === place.thread?.chatId)) {
            useUi.setState({ thread: { ...place.thread } });
        }
        if (place.results) useUi.setState({ results: { ...place.results, convo: c.id } });
    } finally {
        going = false;
    }
}

/** What lies on top of the page, which going to another place leaves behind. */
const NOTHING_ON_TOP = {
    dialog: undefined,
    viewing: undefined,
    reacting: undefined,
    removing: undefined,
    asking: undefined,
    about: undefined,
    forwarding: undefined,
    merging: undefined,
};

/** Follows the browser to one of its entries. Passes over chats that are gone, and entries from before a reload. */
export function follow(state: unknown, inbox: Inbox): void {
    const { places, at } = useTrail.getState();
    const n = numberIn(state);
    const from = stood;
    stood = n;
    const first = places[0]?.n ?? 0;
    const now = places[at]?.n ?? 0;
    const to = places.findIndex((p) => p.n === n);
    const place = places[to];
    if (!place) {
        // From before the page was loaded, so nobody knows what they were. One step passes them all.
        const before = n < from ? 0 : first;
        const end = n > first ? now : before;
        if (end !== n) history.go(end - n);
        return;
    }
    const c = ownerOf(inbox, place.convo);
    if (place.convo !== undefined && !c) {
        useTrail.setState({ at: to });
        history.go(n < now ? -1 : 1);
        return;
    }
    useUi.setState(NOTHING_ON_TOP);
    goTo(to, place, c);
}

/** Lets the browser's Back and Forward lead through the places, where the person has a mouse or a keyboard. */
export function useBrowserHistory(inbox: Inbox): void {
    const touch = useTouch();
    const latest = useRef(inbox);
    useLayoutEffect(() => {
        latest.current = inbox;
    });
    useEffect(() => {
        if (touch) return;
        const { places, at } = useTrail.getState();
        stood = places[at]?.n ?? 0;
        history.replaceState({ place: stood }, "");
        entries = true;
        const onPop = (e: PopStateEvent) => follow(e.state, latest.current);
        window.addEventListener("popstate", onPop);
        return () => {
            entries = false;
            window.removeEventListener("popstate", onPop);
        };
    }, [touch]);
}

/** The nearest earlier place that is still there. */
function earlier({ places, at }: Trail, inbox: Inbox) {
    const open = ownerOf(inbox, useUi.getState().selected);
    for (let n = at - 1; places[n]; n--) {
        const place = places[n];
        const c = place && ownerOf(inbox, place.convo);
        // One that became part of the open chat is where the person is already.
        if (place && c && (c !== open || place.convo === open.id)) return { n, place, c };
    }
    return undefined;
}

/** Whether there is an earlier place to go back to. */
export const useHasBefore = (inbox: Inbox): boolean => useTrail((t) => !!earlier(t, inbox));

/** Goes back to the place before this one, by touch. Returns false if there is none. */
export function goBack(inbox: Inbox): boolean {
    const found = earlier(useTrail.getState(), inbox);
    if (found) goTo(found.n, found.place, found.c);
    return !!found;
}

/** Goes back to where the person came from, unless that was the list of chats. Returns false then. */
export function backWithin(inbox: Inbox): boolean {
    const { places, at } = useTrail.getState();
    return !!places[at]?.within && goBack(inbox);
}
