/** @file What the person can do with merged chats: make one, change it and split it, each with a way back. */

import { Merge, Plus, Split, type LucideIcon } from "lucide-react";
import { buildConversations, canMerge, type Conversation } from "../domain/inbox.ts";
import { inShort } from "../domain/text.ts";
import type { Chat } from "../domain/types.ts";
import { Unseen, type Source } from "../source/source.ts";
import { useUi } from "./state.ts";
import { say, withReason } from "./notice.ts";

/** Says what came of a change. One that Beeper took hasn't failed, even if it doesn't show yet. */
const told = (e: unknown, failed: string) => (e instanceof Unseen ? e.message : withReason(failed, e));
/** Opens a chat, or none. */
const select = (id: string | undefined) => useUi.getState().set({ selected: id });

/** Says what happened, with a way back. */
function done(text: string, undo: () => Promise<unknown>): void {
    const failed = (e: unknown) => say(told(e, "Couldn't undo that."));
    say(text, { undo: () => void undo().catch(failed) });
}

/** The pinned conversations as they are now, in order. */
function pinsOf(source: Source): Conversation[] {
    const { chats, merged } = source.snapshot();
    return buildConversations(chats, merged, { networks: new Map(), accounts: new Map() })
        .filter((c) => c.pinOrder !== undefined)
        .toSorted((a, b) => (a.pinOrder ?? 0) - (b.pinOrder ?? 0));
}

/**
 * Beeper keeps the order of the pins by id, and a merge or a split changes ids. This gives each pin the first place
 * that one of its chats had before. The merge or split itself is done, so a failure isn't worth a message.
 */
async function keepPlaces(source: Source, before: Conversation[]): Promise<void> {
    const was = new Map(before.flatMap((c, i) => c.chats.map((x): [string, number] => [x.id, i])));
    const place = (c: Conversation) => Math.min(...c.chats.map((x) => was.get(x.id) ?? Infinity));
    const now = pinsOf(source)
        .map((c) => ({ id: c.id, at: place(c) }))
        .toSorted((a, b) => (a.at === b.at ? 0 : a.at - b.at))
        .map((c) => c.id);
    if (now.length > 1 && now.join() !== before.map((c) => c.id).join()) {
        await source.arrangePins(now).catch(() => undefined);
    }
}

/** Merges the picked chats under one name, opens the result and offers to undo it. */
export async function merge(source: Source, name: string, picked: Conversation[]): Promise<void> {
    const ids = picked.flatMap((c) => c.chats.map((x) => x.id));
    const pins = pinsOf(source);
    const id = await source.merge(name, ids);
    select(id);
    done(`Merged ${ids.length} chats${name ? ` into ${name}` : ""}`, async () => {
        const pinned = pinsOf(source);
        await source.split(id);
        if (useUi.getState().selected === id) select(ids[0]);
        await keepPlaces(source, pinned);
    });
    // Beeper reads a merged chat's pin from the merged chat itself. Here its members' pins show either way.
    if (picked.some((c) => c.pinOrder !== undefined)) {
        await source.organise(id, { pinned: true }).catch(() => undefined);
    }
    await keepPlaces(source, pins);
}

/** Adds chats to a merged one, and offers to undo it. If one fails, it says how many were added. */
export async function addTo(source: Source, c: Conversation, picked: Conversation[]): Promise<void> {
    const undos: (() => Promise<void>)[] = [];
    const chats = picked.flatMap((p) => p.chats);
    const back = async () => {
        for (const undo of undos.toReversed()) await undo();
    };
    try {
        for (const chat of chats) undos.push(await source.regroup(c.id, chat.id, true));
    } catch (e) {
        if (!undos.length) throw e;
        done(withReason(`Added only ${undos.length} of ${chats.length} chats to ${c.name}.`, e), back);
        return;
    }
    done(`Added ${inShort(picked.map((p) => p.name))} to ${c.name}`, back);
}

/** Takes a chat out of a merged one, and offers to undo it. */
export async function takeOut(source: Source, c: Conversation, chat: Chat): Promise<void> {
    const undo = await source.regroup(c.id, chat.id, false);
    done(`Took ${chat.name} out of ${c.name}`, undo);
}

/** Splits a merged chat into its chats, and offers to undo it. */
export async function split(source: Source, c: Conversation): Promise<void> {
    const pins = pinsOf(source);
    const undo = await source.split(c.id);
    if (useUi.getState().selected === c.id) select(c.chats[0].id);
    done(`Split ${c.name} into separate chats`, async () => {
        const id = await undo();
        // It comes back under a new id.
        const { routes, preferred, set } = useUi.getState();
        const [route, usual] = [routes[c.id], preferred[c.id]];
        set({
            selected: id,
            ...(route ? { routes: { ...routes, [id]: route } } : {}),
            ...(usual ? { preferred: { ...preferred, [id]: usual } } : {}),
        });
        await keepPlaces(source, pins);
    });
    await keepPlaces(source, pins);
}

/** Runs a change that has no form of its own to show an error in. */
export function attempt(c: Conversation, change: Promise<void>): void {
    change.catch((e: unknown) => say(told(e, `Couldn't change ${c.name}.`)));
}

/** Something that can be done about merging, as a menu shows it. */
interface Action {
    id: string;
    icon: LucideIcon;
    label: string;
    run: () => void;
}

/** What a chat's menus offer about merging. */
export function mergeActions(source: Source, c: Conversation): Action[] {
    const choose = () => useUi.getState().set({ merging: c.id });
    if (canMerge(c)) return [{ id: "merge", icon: Merge, label: "Merge with another chat", run: choose }];
    if (!c.merged || c.fixed) return [];
    return [
        { id: "add", icon: Plus, label: "Add a chat", run: choose },
        { id: "split", icon: Split, label: "Split into separate chats", run: () => attempt(c, split(source, c)) },
    ];
}
