/** @file Which chats hold a draft, when each was last changed, and how to discard them. */

import { useMemo } from "react";
import type { Conversation } from "../domain/inbox.ts";
import { say } from "./notice.ts";
import { omit, useUi, type UiState } from "./state.ts";

/** The parts of the page's state that say which chats hold a draft. */
type Written = Pick<UiState, "drafts" | "attached" | "draftedAt">;

/** Whether words or files wait in a conversation to be sent. */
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

/** The conversations with a draft, the one changed last first. Those saved without a time come last. */
export const draftIds = (s: Written): string[] =>
    [...new Set([...Object.keys(s.drafts), ...Object.keys(s.attached)])]
        .filter((id) => hasDraft(s, id))
        .sort((a, b) => (s.draftedAt[b] ?? 0) - (s.draftedAt[a] ?? 0));

/** How many files wait, in words. */
export const countFiles = (n: number): string => (n === 1 ? "1 file" : `${n} files`);

/** What a conversation's draft looks like in the list. Undefined if it has none. */
export function useDraftText(id: string): string | undefined {
    const text = useUi((s) => s.drafts[id]?.trim());
    const files = useUi((s) => s.attached[id]?.length ?? 0);
    if (text) return text;
    return files ? countFiles(files) : undefined;
}

/** Those of these conversations that hold a draft, and how many files wait in them. */
export function useDrafted(list: Conversation[]): { drafted: Conversation[]; files: number } {
    const drafts = useUi((s) => draftIds(s).join("\n"));
    const attached = useUi((s) => s.attached);
    return useMemo(() => {
        const ids = new Set(drafts.split("\n"));
        const drafted = list.filter((c) => ids.has(c.id));
        return { drafted, files: drafted.reduce((n, c) => n + (attached[c.id]?.length ?? 0), 0) };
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
 * Discards the drafts of these conversations, with a way to undo. Nothing is sent. A network that the person picked for
 * a merged chat stays picked, and so do edits of sent messages.
 */
export function discardDrafts(list: Conversation[], next?: string): void {
    const ids = list.map((c) => c.id);
    const old = useUi.getState();
    const without = <T>(all: Record<string, T>) => ids.reduce(omit, all);
    useUi.setState({
        ...{ drafts: without(old.drafts), draftedAt: without(old.draftedAt), people: without(old.people) },
        ...{ replies: without(old.replies), attached: without(old.attached), held: without(old.held) },
        landing: { id: next },
    });
    let undone = false;
    const undo = () => {
        undone = true;
        putBack(ids, old);
    };
    say(list.length === 1 && list[0] ? `Discarded the draft to ${list[0].name}` : `Discarded ${ids.length} drafts`, {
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
