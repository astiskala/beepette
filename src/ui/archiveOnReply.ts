import { useEffect, useRef } from "react";
import { isUnread, type Conversation } from "../domain/inbox.ts";
import type { Draft, Source } from "../source/source.ts";
import { archive, neighbour } from "./actions.ts";
import { useSource, type Inbox } from "./data.ts";
import { omit, useUi } from "./state.ts";

/** Sends these in order. If the person wants that, the chat is archived once they have arrived. */
export function sendIn(source: Source, chatId: string, drafts: Draft[]): void {
    const known = source.page(chatId).messages.map((m) => m.id);
    console.info('DBG send', useUi.getState().archiveOnReply, known.length, source.page(chatId).hasOlder);
    for (const d of drafts) source.send(chatId, d);
    if (!useUi.getState().archiveOnReply || drafts.some((d) => d.edits)) return;
    useUi.setState((s) => ({ replied: { ...s.replied, [chatId]: s.replied[chatId] ?? known } }));
}

/** Leaves a chat in the inbox after all, because the person goes on in it. */
export const keepOpen = (c: Conversation): void =>
    useUi.setState((s) => ({ replied: c.chats.reduce((r, x) => omit(r, x.id), s.replied) }));

/** Whether everything sent since has reached the network. A message that failed has to stay in sight. */
function arrived(source: Source, chatId: string, known: string[]): boolean {
    const { messages } = source.page(chatId);
    // Older ones can be loaded meanwhile. They go above what was there, and say nothing about the reply.
    const start = Math.max(
        0,
        messages.findIndex((m) => known.includes(m.id)),
    );
    const sent = messages.slice(start).filter((m) => m.mine && !known.includes(m.id));
    return sent.length > 0 && sent.every((m) => !m.queuedId && (m.delivery === "sent" || m.delivery === "delivered"));
}

/** Whether the chat still belongs in the inbox: it is pinned, someone answered, or more is being written. */
function stays(source: Source, c: Conversation, chatId: string): boolean {
    const s = useUi.getState();
    return (
        c.archived ||
        c.pinOrder !== undefined ||
        isUnread(c) ||
        source.page(chatId).messages.at(-1)?.mine !== true ||
        !!s.drafts[c.id]?.trim() ||
        !!s.replies[c.id] ||
        !!s.edits[c.id] ||
        !!s.attached[c.id]?.length ||
        !!s.reading[c.id] ||
        !!s.preparingVoice[c.id]
    );
}

/** Archives a chat after the person replied in it, if they turned that on. */
export function useArchiveOnReply(inbox: Inbox, order: Conversation[]): void {
    const source = useSource();
    const latest = useRef({ inbox, order });
    useEffect(() => void (latest.current = { inbox, order }));
    useEffect(
        () =>
            source.subscribe(() => {
                const { replied, archiveOnReply, set } = useUi.getState();
                for (const [chatId, known] of Object.entries(replied)) {
                    const pg = source.page(chatId).messages;
                    console.info('DBG arr', pg.length, known.length, pg.findIndex((m) => known.includes(m.id)), JSON.stringify(pg.filter((m) => !known.includes(m.id)).map((m) => [m.mine, m.delivery, !!m.queuedId, m.body.kind, pg.indexOf(m)])));
                    if (!arrived(source, chatId, known)) continue;
                    set({ replied: omit(useUi.getState().replied, chatId) });
                    const { inbox: now, order: rows } = latest.current;
                    const c = now.all.find((x) => x.chats.some((y) => y.id === chatId));
                    const st = useUi.getState();
                    console.info('DBG go', archiveOnReply, !!c, c && JSON.stringify([c.archived, c.pinOrder, c.unread, c.markedUnread, source.page(chatId).messages.at(-1)?.mine, st.drafts[c.id], !!st.replies[c.id], !!st.edits[c.id], st.attached[c.id]?.length, st.reading[c.id], st.preparingVoice[c.id]]));
                    if (archiveOnReply && c && !stays(source, c, chatId)) archive(source, c, neighbour(rows, c.id));
                }
            }),
        [source],
    );
}
