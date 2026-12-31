/** @file Takes drafts along when a chat is merged or a merged chat is split, here or in another of Beeper's apps. */

import { useEffect } from "react";
import type { Conversation } from "../domain/inbox.ts";
import { partsOf } from "../domain/threads.ts";
import { omit, useUi, type UiState } from "./state.ts";

/** What is written under the name of a conversation. */
type Written = Pick<UiState, "drafts" | "draftedAt" | "people" | "replies" | "attached" | "edits" | "held">;

/** Moves what is under one name to another, where it joins what is there already. */
function moved<T>(all: Record<string, T>, from: string, to: string, join: (there: T, came: T) => T): Record<string, T> {
    const came = all[from];
    if (came === undefined) return all;
    const there = all[to];
    return { ...omit(all, from), [to]: there === undefined ? came : join(there, came) };
}

/** Moves a draft to the conversation that holds its chat now. It still goes to that chat, unless something waits there. */
function moveDraft(s: Written, from: string, to: Conversation, chatId: string): Written {
    const waits = !!s.drafts[to.id]?.trim() || !!s.attached[to.id]?.length;
    const held = omit(s.held, from);
    return {
        drafts: moved(s.drafts, from, to.id, (a, b) => [a, b].filter((x) => x.trim()).join("\n")),
        draftedAt: moved(s.draftedAt, from, to.id, Math.max),
        people: moved(s.people, from, to.id, (a, b) => [...a, ...b]),
        attached: moved(s.attached, from, to.id, (a, b) => [...a, ...b]),
        // A reply decides where all of it goes, which must not change for the words that wait there.
        replies: waits ? omit(s.replies, from) : moved(s.replies, from, to.id, (there) => there),
        held: waits || !to.merged ? held : { ...held, [to.id]: chatId },
        edits: s.edits,
    };
}

/**
 * Moves the drafts and edits whose conversation is gone to the one that holds their chat now. Those of a chat that is
 * nowhere stay, and so do those that nothing says the chat of. Threads are named by their chat, which stays the same.
 */
export function followChats(all: Conversation[]): void {
    const s = useUi.getState();
    const shown = new Set(all.map((c) => c.id));
    const lost = (o: Record<string, unknown>) => Object.keys(o).filter((id) => !shown.has(id) && !partsOf(id));
    const owner = (chatId: string | undefined) => all.find((c) => c.chats.some((x) => x.id === chatId));
    let next: Written = s;
    for (const id of new Set([s.drafts, s.attached, s.replies].flatMap(lost))) {
        const chatId = s.replies[id]?.chatId ?? s.routes[id] ?? s.held[id] ?? id;
        const to = owner(chatId);
        if (to) next = moveDraft(next, id, to, chatId);
    }
    for (const id of lost(s.edits)) {
        const to = owner(s.edits[id]?.message.chatId);
        // One that is being made there goes first.
        if (to && !next.edits[to.id]) next = { ...next, edits: moved(next.edits, id, to.id, (there) => there) };
    }
    if (next === s) return;
    const { drafts, draftedAt, people, replies, attached, edits, held } = next;
    useUi.setState({ drafts, draftedAt, people, replies, attached, edits, held });
}

/** Keeps every draft with its chat, also one that is restored or gets its file only after the chats have changed. */
export function useDraftsFollow(all: Conversation[]): void {
    useEffect(() => {
        followChats(all);
        return useUi.subscribe((s, before) => {
            if (
                s.drafts !== before.drafts ||
                s.attached !== before.attached ||
                s.replies !== before.replies ||
                s.edits !== before.edits
            ) {
                followChats(all);
            }
        });
    }, [all]);
}
