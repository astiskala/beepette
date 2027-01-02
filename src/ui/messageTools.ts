/** @file What the buttons, menus and gestures on a message do, and which of them it has. */

import { takesReaction, type Allowed } from "../domain/allowed.ts";
import { bare, toned } from "../domain/emoji.ts";
import { peopleIn } from "../domain/mentions.ts";
import { toMarkers } from "../domain/rich.ts";
import type { Chat, Message } from "../domain/types.ts";
import type { Source } from "../source/source.ts";
import { useUi } from "./state.ts";
import { focusComposer, say, withReason } from "./notice.ts";

/** Starts an answer to a message, and moves to the composer. */
export function startReply(convo: string, m: Message): void {
    useUi.setState((s) => ({ replies: { ...s.replies, [convo]: m } }));
    focusComposer();
}

/** Puts a message's words in the composer to change them. What was being written there is kept. */
export function startEdit(convo: string, m: Message): void {
    if (m.body.kind !== "text") return;
    const text = m.body.rich ? toMarkers(m.body.rich) : m.body.text;
    const people = peopleIn(m.body.rich ?? []);
    useUi.setState((s) => ({ edits: { ...s.edits, [convo]: { message: m, text, people } } }));
    focusComposer();
}

/** Adds or removes a reaction, and says so if that fails. */
export function react(source: Source, m: Message, key: string, on: boolean): void {
    source.react(m.chatId, m.id, key, on).catch((e: unknown) => {
        say(withReason(`Couldn't ${on ? "add" : "remove"} ${key}.`, e));
    });
}

/** Whether a double click landed on the message itself, rather than on something in it that has a use of its own. */
export const isBubble = (el: Element): boolean =>
    !!el.closest("[data-bubble]") && !el.closest("a, button, input, video");

/** Adds the reaction the person chose for a double click, or takes it back. */
export function reactFast(source: Source, m: Message, can: boolean, chat: Chat | undefined): void {
    const { doubleClick, skinTone } = useUi.getState();
    if (!doubleClick || !can) return;
    // The browser has selected a word by now.
    getSelection()?.removeAllRanges();
    const best = toned(doubleClick, skinTone);
    const key = takesReaction(chat?.capabilities, best) ? best : doubleClick;
    const mine = m.reactions?.find((r) => r.mine && bare(r.key) === bare(key));
    if (mine) react(source, m, mine.key, false);
    else if (takesReaction(chat?.capabilities, key)) react(source, m, key, true);
    else say(`This chat's network doesn't accept ${key}.`);
}

/** Copies words, and says so if the browser refuses. */
export async function copy(text: string): Promise<void> {
    try {
        await navigator.clipboard.writeText(text);
    } catch {
        say("Your browser didn't allow copying. Try again.");
    }
}

/** The words of a message, if it has any. */
export const copyable = ({ body }: Message): string | undefined => {
    if (body.kind === "text" || body.kind === "notice") return body.text;
    return "mime" in body ? body.caption : undefined;
};

/** What there is to say about a message, as the name of a menu item: who read it and reacted, or how it stands. */
export function infoLabel(m: Message): string | undefined {
    const reacted = m.reactions?.some((r) => r.by?.length);
    if (m.seen?.length) return reacted ? "Who saw it and reacted" : "Who saw it";
    if (reacted) return "Who reacted";
    const isGone = m.body.kind === "locked" || m.body.kind === "deleted";
    return isGone || (m.mine && m.delivery) ? "About this message" : undefined;
}

/** Whether a message's menu would have anything in it. A message of a thread always leads somewhere. */
export const hasItems = (m: Message, can: Allowed, threaded: boolean): boolean =>
    threaded ||
    can.reply ||
    can.thread ||
    can.edit ||
    can.remove ||
    !!copyable(m) ||
    !!infoLabel(m) ||
    "mime" in m.body;

/** Whether there is something to say under a message in the middle of a run. */
export const needsStatus = (m: Message, bad: boolean): boolean =>
    m.queuedId !== undefined || bad || !!m.edited || !!m.outdated || !!m.unencrypted || !!m.disappears;
