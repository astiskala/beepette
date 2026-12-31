/** @file Which chats hold a draft, when each was last changed, and how to discard them. */

import { useMemo } from "react";
import type { Conversation } from "../domain/inbox.ts";
import { isOf } from "../domain/threads.ts";
import { say } from "./notice.ts";
import { omit, useUi, type UiState } from "./state.ts";

/** The parts of the page's state that say which chats hold a draft. */
type Written = Pick<UiState, "drafts" | "attached" | "draftedAt">;

/** Whether words or files wait to be sent under this name, which is that of a conversation or a thread. */
const hasDraft = ({ drafts, attached }: Written, id: string): boolean => !!drafts[id]?.trim() || !!attached[id]?.length;

// Watching the state covers every way to change a draft: typing, attaching, forwarding, recording and sending.
useUi.subscribe((now, before) => {
    // Drafts that are put back bring their own times.
    if (now.draftedAt !== before.draftedAt) return;
    if (now.drafts === before.drafts && now.attached === before.attached) return;
    const ids = new Set([now.drafts, before.drafts, now.attached, before.attached].flatMap((o) => Object.keys(o)));
    const changed = [...ids].filter(
        (id) => now.drafts[id] !== before.drafts[id] || now.attached[id] !== before.attached[id],
    );
    if (!changed.length) return;
    const at = Date.now();
    useUi.setState(({ draftedAt }) => ({
        draftedAt: changed.reduce((all, id) => (hasDraft(now, id) ? { ...all, [id]: at } : omit(all, id)), draftedAt),
    }));
});

/** Every visible row asks on each keystroke. Share the sort for that immutable store snapshot only. */
const ordered = new WeakMap<Written, readonly string[]>();

/** The conversations and threads with a draft, the one changed last first. Those saved without a time come last. */
export function draftIds(s: Written): readonly string[] {
    const known = ordered.get(s);
    if (known) return known;
    const ids = [...new Set([...Object.keys(s.drafts), ...Object.keys(s.attached)])]
        .filter((id) => hasDraft(s, id))
        .toSorted((a, b) => (s.draftedAt[b] ?? 0) - (s.draftedAt[a] ?? 0));
    ordered.set(s, ids);
    return ids;
}

/** Those of these drafts that belong to a conversation, in its chat or in its threads. */
export const draftsOf = (c: Conversation, ids: readonly string[]): string[] => ids.filter((id) => isOf(c, id));

/** How many files wait, in words. */
export const countFiles = (n: number): string => (n === 1 ? "1 file" : `${n} files`);

/** The draft that the list shows of a conversation: the one changed last. The text is missing if there is none. */
export function useDraftOf(c: Conversation): { id: string; text?: string | undefined; others: number } {
    const own = useUi((s) => draftsOf(c, draftIds(s)).join("\n"));
    const ids = own ? own.split("\n") : [];
    const id = ids[0] ?? c.id;
    const words = useUi((s) => s.drafts[id]?.trim());
    const files = useUi((s) => s.attached[id]?.length ?? 0);
    const others = Math.max(0, ids.length - 1);
    if (words) return { id, text: words, others };
    return { id, text: files ? countFiles(files) : undefined, others };
}

/** Those of these conversations that hold drafts, how many drafts that is, and how many files wait in them. */
export function useDrafted(list: Conversation[]): { drafted: Conversation[]; count: number; files: number } {
    const drafts = useUi((s) => draftIds(s).join("\n"));
    const attached = useUi((s) => s.attached);
    return useMemo(() => {
        const all = drafts.split("\n");
        const drafted = list.filter((c) => draftsOf(c, all).length > 0);
        const ids = drafted.flatMap((c) => draftsOf(c, all));
        return { drafted, count: ids.length, files: ids.reduce((n, id) => n + (attached[id]?.length ?? 0), 0) };
    }, [list, drafts, attached]);
}

/** Entries of `was` for these ids, joined with those of `now`. */
function rejoin<T>(ids: string[], was: Record<string, T>, now: Record<string, T>, join: (was: T, now: T) => T) {
    const back = ids.flatMap((id) => {
        const [a, b] = [was[id], now[id]];
        return a === undefined ? [] : [[id, b === undefined ? a : join(a, b)] as const];
    });
    return { ...now, ...Object.fromEntries(back) };
}

/** Puts discarded drafts back. What was written there since stays, after the old words. */
function putBack(ids: string[], old: UiState): void {
    const both = (a: string, b: string) => [a, b].filter((x) => x.trim()).join("\n");
    const newer = <T>(_: T, now: T): T => now;
    useUi.setState((s) => ({
        drafts: rejoin(ids, old.drafts, s.drafts, both),
        draftedAt: rejoin(ids, old.draftedAt, s.draftedAt, newer),
        people: rejoin(ids, old.people, s.people, (a, b) => [...a, ...b]),
        replies: rejoin(ids, old.replies, s.replies, newer),
        attached: rejoin(ids, old.attached, s.attached, (a, b) => [...a, ...b]),
        held: rejoin(ids, old.held, s.held, newer),
    }));
}

/**
 * Discards the drafts of these conversations and their threads, with a way to undo. Nothing is sent. A network that the person picked for
 * a merged chat stays picked, and so do edits of sent messages.
 */
export function discardDrafts(list: Conversation[], next?: string): void {
    const old = useUi.getState();
    const drafted = list.flatMap((c) => draftsOf(c, draftIds(old)));
    const ids = [...new Set([...list.map((c) => c.id), ...drafted])];
    const without = <T>(all: Record<string, T>) => ids.reduce(omit, all);
    useUi.setState({
        drafts: without(old.drafts),
        draftedAt: without(old.draftedAt),
        people: without(old.people),
        replies: without(old.replies),
        attached: without(old.attached),
        held: without(old.held),
        landing: { id: next },
    });
    let undone = false;
    const undo = () => {
        undone = true;
        putBack(ids, old);
    };
    const [only] = list;
    say(only && drafted.length === 1 ? `Discarded the draft to ${only.name}` : `Discarded ${drafted.length} drafts`, {
        undo,
    });
    const { toast } = useUi.getState();
    const stop = useUi.subscribe((s) => {
        if (s.toast === toast) return;
        stop();
        // Pressing Undo takes the message away first. The files are needed until it is certain that nobody did.
        setTimeout(() => {
            if (!undone) for (const id of ids) for (const f of old.attached[id] ?? []) URL.revokeObjectURL(f.url);
        });
    });
}
