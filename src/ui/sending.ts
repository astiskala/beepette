/** @file Sends what is in the composer. */

import { useEffect } from "react";
import type { Conversation as Convo } from "../domain/inbox.ts";
import type { Chat } from "../domain/types.ts";
import type { Source } from "../source/source.ts";
import { sendIn } from "./archiveOnReply.ts";
import { say, wordsOf } from "./notice.ts";
import { draftsFor, type Ready } from "./outgoing.ts";
import { omit, useUi } from "./state.ts";
import { dropFile } from "./tray.ts";

/**
 * Records that something was sent to one chat of a conversation. The person's pick of a network is used up. From here
 * on a merged chat goes by its newest message, which is this one.
 */
export function noteSent(c: Convo, chat: Chat, thread?: string): void {
    // A slow clock must not put it before what is there already.
    const others = c.chats.map(({ lastMessage: m }) => (m && m !== "none" ? m.at + 1 : 0));
    const at = Math.max(Date.now(), ...others);
    useUi.setState((s) => ({
        // A poll can leave while an unrelated draft still needs its destination. A thread never used the pick.
        ...(thread === undefined && !s.drafts[c.id]?.trim() && !s.attached[c.id]?.length && !s.reading[c.id]
            ? { routes: omit(s.routes, c.id), held: omit(s.held, c.id) }
            : {}),
        sentOn: { ...s.sentOn, [c.id]: { chatId: chat.id, at, ...(thread === undefined ? {} : { thread }) } },
    }));
}

/**
 * Calls this each time the person sends something in a conversation, with the first message's id if it went to a thread.
 * The messages themselves can't tell: one that leaves quickly is already sent when it is first drawn.
 */
export function useOnSent(convo: string, onSent: (thread: string | undefined) => void): void {
    useEffect(
        () =>
            useUi.subscribe(({ sentOn: { [convo]: now } }, before) => {
                if (now && now !== before.sentOn[convo]) onSent(now.thread);
            }),
        [convo, onSent],
    );
}

/** Sends what is written and attached under this name, and then clears it. If it can't be queued, everything stays. */
export function sendAll(source: Source, c: Convo, convo: string, ready: Ready): void {
    try {
        sendIn(source, ready.chat.id, draftsFor(ready, useUi.getState().markers));
    } catch (e) {
        // The words stay in the composer.
        say(wordsOf(e, "This couldn't be sent."));
        return;
    }
    for (const { file } of ready.files) dropFile(convo, file);
    useUi.setState((s) =>
        ready.edits
            ? { edits: omit(s.edits, convo) }
            : {
                  drafts: omit(s.drafts, convo),
                  people: omit(s.people, convo),
                  replies: omit(s.replies, convo),
              },
    );
    if (!ready.edits) noteSent(c, ready.chat, ready.thread?.first.id);
}
