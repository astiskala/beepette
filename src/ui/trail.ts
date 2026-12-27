/**
 * @file Remembers which chats and messages the person went to, for the way back and forward. It lives in memory only, and
 * never in the browser's own history, which is stored unencrypted. Signing out and locking load a fresh page, which
 * empties it.
 */

import { ChevronLeft, ChevronRight, type LucideIcon } from "lucide-react";
import { useMemo } from "react";
import { create } from "zustand";
import type { Conversation } from "../domain/inbox.ts";
import { show } from "./actions.ts";
import type { Inbox } from "./data.ts";
import { useUi, type Target, type UiState } from "./state.ts";

/** A place that the person went to. */
interface Place {
    convo: string;
    /** The message that led there, such as a search result. */
    target?: Target;
    /** Where they were reading when they left. Missing until the messages have moved. */
    spot?: Target;
    results?: UiState["results"];
    /** They came from another place, without the list of chats in between. */
    within: boolean;
}

/** The places in order, and which of them the person is at or was at last. */
interface Trail {
    places: Place[];
    at: number;
}

/** How many places to remember. */
const MOST = 100;

const useTrail = create<Trail>()(() => ({ places: [], at: -1 }));

/** Set while going back or forward, which adds no place. */
let going = false;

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

// Watching the state covers every way to a chat: the list, the keys, a search, a quote, a notification or a merge.
useUi.subscribe((now, before) => {
    if (going) return;
    const opened = now.selected !== before.selected;
    const jumped = now.target !== before.target ? now.target : undefined;
    if (before.selected !== undefined && (opened || jumped)) leave();
    if (now.selected !== undefined && (opened || jumped)) {
        const { places, at } = useTrail.getState();
        // Closed and opened again, it is still the same place.
        if (!jumped && places[at]?.convo === now.selected) amend({ within: false });
        else {
            const place: Place = {
                convo: now.selected,
                within: before.selected !== undefined,
                ...(jumped ? { target: jumped } : {}),
            };
            const next = [...places.slice(0, at + 1), place].slice(-MOST);
            useTrail.setState({ places: next, at: next.length - 1 });
        }
    }
    const { results } = now;
    if (results !== before.results && (!results || results.convo === now.selected)) amend({ results });
});

/** Finds the conversation of a place. A chat that was merged since is found in the merged one. */
const ownerOf = ({ byId, all }: Inbox, id: string): Conversation | undefined =>
    byId.get(id) ?? all.find((c) => c.chats.some((x) => x.id === id));

/** The nearest place before (-1) or after (1) this one that is still there. */
function reach({ places, at }: Trail, step: -1 | 1, selected: string | undefined, inbox: Inbox) {
    const open = selected === undefined ? undefined : inbox.byId.get(selected);
    // With no chat open, the way back leads to the last one.
    for (let n = !open && step < 0 ? at : at + step; places[n]; n += step) {
        const place = places[n];
        const c = place && ownerOf(inbox, place.convo);
        // One that became part of the open chat is where the person is already.
        if (place && c && (c !== open || place.convo === open.id)) return { n, place, c };
    }
    return undefined;
}

/**
 * Goes to the place before (-1) or after (1) this one. Returns false if there is none. What is written and where it goes
 * belong to each chat, so they stay as they are. It marks nothing as read by itself.
 */
export function travel(step: -1 | 1, inbox: Inbox): boolean {
    const { selected } = useUi.getState();
    const found = reach(useTrail.getState(), step, selected, inbox);
    if (!found) return false;
    const { n, place, c } = found;
    going = true;
    try {
        if (selected !== undefined) leave();
        useTrail.setState({ at: n });
        // A chat opens at its end by itself.
        const spot = place.spot?.end && selected !== c.id ? undefined : (place.spot ?? place.target);
        show(c, spot && { ...spot });
        if (place.results) useUi.setState({ results: { ...place.results, convo: c.id } });
    } finally {
        going = false;
    }
    return true;
}

/** Goes back to where the person came from, unless that was the list of chats. Returns false then. */
export function backWithin(inbox: Inbox): boolean {
    const { places, at } = useTrail.getState();
    return !!places[at]?.within && travel(-1, inbox);
}

/** Back or forward, as the buttons and the palette show it. */
interface Way {
    id: "back" | "forward";
    name: string;
    icon: LucideIcon;
    key: string;
    /** The conversation it leads to. */
    to: Conversation | undefined;
    label: string;
    run: () => void;
}

/** The ways back and forward from here. */
export function useWays(inbox: Inbox): [Way, Way] {
    const trail = useTrail();
    const selected = useUi((s) => s.selected);
    return useMemo(() => {
        const way = (id: Way["id"], name: string, icon: LucideIcon, key: string, step: -1 | 1): Way => {
            const to = reach(trail, step, selected, inbox)?.c;
            return {
                id,
                name,
                icon,
                key,
                to,
                label: to ? `${name} to ${to.name}` : name,
                run: () => travel(step, inbox),
            };
        };
        return [way("back", "Back", ChevronLeft, "B", -1), way("forward", "Forward", ChevronRight, "F", 1)];
    }, [trail, selected, inbox]);
}
