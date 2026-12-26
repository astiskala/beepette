import type { Allowed } from "../domain/allowed.ts";
import { peopleIn } from "../domain/mentions.ts";
import { toMarkers } from "../domain/rich.ts";
import type { Message } from "../domain/types.ts";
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

/** The words of a message, if it has any. */
export const copyable = (m: Message) =>
    m.body.kind === "text" || m.body.kind === "notice" ? m.body.text : "mime" in m.body ? m.body.caption : undefined;

/** What there is to say about who read a message and who reacted, as the name of a menu item. */
export function infoLabel(m: Message): string | undefined {
    const reacted = m.reactions?.some((r) => r.by?.length);
    if (m.seen?.length) return reacted ? "Who saw it and reacted" : "Who saw it";
    return reacted ? "Who reacted" : undefined;
}

/** Whether a message's menu would have anything in it. */
export const hasItems = (m: Message, can: Allowed): boolean =>
    can.reply || can.edit || can.remove || !!copyable(m) || !!infoLabel(m) || "mime" in m.body;

/** Whether there is something to say under a message in the middle of a run. */
export const needsStatus = (m: Message, bad: boolean): boolean =>
    m.queuedId !== undefined || bad || !!m.edited || !!m.outdated || !!m.disappears;
