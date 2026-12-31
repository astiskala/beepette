/** @file Keeps drafts between visits, along with where they go and what they answer. */

import { useEffect } from "react";
import { isEqual } from "es-toolkit";
import type { Message } from "../domain/types.ts";
import { bodyText } from "../domain/preview.ts";
import type { Drafts, Session, Unfinished } from "../source/source.ts";
import { useUi, type UiState } from "./state.ts";

/** Which message is answered, without its words. It may be deleted while nobody here looks at its chat. */
function reference(m: Message): Message {
    // Named one by one, so that nothing a message gains later is saved by accident.
    const { id, chatId, senderId, senderName, senderPicture, mine, at, disappears, delivery } = m;
    return {
        id,
        chatId,
        senderId,
        senderName,
        mine,
        at,
        ...(senderPicture ? { senderPicture } : {}),
        ...(disappears ? { disappears } : {}),
        ...(delivery ? { delivery } : {}),
        body: { kind: "text", text: "" },
    };
}
/** The parts of the page's state that drafts are made of. */
type Writing = Pick<UiState, "drafts" | "draftedAt" | "people" | "replies" | "routes" | "held" | "preferred">;

/** What is worth keeping. Files, and edits of sent messages, last until the page closes. */
export function kept({ drafts, draftedAt, people, replies, routes, held, preferred }: Writing): Drafts {
    const ids = [...new Set([drafts, replies, routes, preferred].flatMap((o) => Object.keys(o)))];
    return Object.fromEntries(
        ids.flatMap((id) => {
            const [text, reply, picked, usual] = [drafts[id] ?? "", replies[id], people[id], preferred[id]];
            const route = routes[id] ?? (text.trim() ? held[id] : undefined);
            const at = text.trim() ? draftedAt[id] : undefined;
            if (!text.trim() && !reply && !route && !usual) return [];
            return [
                [
                    id,
                    {
                        text,
                        ...(at === undefined ? {} : { at }),
                        ...(picked?.length ? { people: picked } : {}),
                        ...(reply ? { reply: reference(reply) } : {}),
                        ...(route ? { route } : {}),
                        ...(usual ? { preferred: usual } : {}),
                    },
                ],
            ];
        }),
    );
}

/** What isn't kept: files that were attached, and edits that weren't saved. */
export function unfinished({ attached, edits }: Pick<UiState, "attached" | "edits">): Unfinished[] {
    return [
        ...Object.entries(attached).flatMap(([chatId, files]) =>
            files.map(({ info, data }) => ({ chatId, text: "", file: { name: info.name, data } })),
        ),
        ...Object.entries(edits)
            .filter(([, { message, text }]) => text.trim() && text !== bodyText(message.body))
            .map(([chatId, { text }]) => ({ chatId, text })),
    ];
}

/** Puts saved drafts back. What the person has started since then wins. */
export function restored(saved: Drafts, now: Writing): Writing {
    const pick = <T>(f: (d: Drafts[string]) => T | undefined): Record<string, T> =>
        Object.fromEntries(
            Object.entries(saved).flatMap(([id, d]) => {
                const value = f(d);
                return value === undefined || id in now.drafts || id in now.replies ? [] : [[id, value]];
            }),
        );
    const always = (f: (d: Drafts[string], id: string) => string | undefined): Record<string, string> =>
        Object.fromEntries(
            Object.entries(saved).flatMap(([id, d]) => {
                const value = f(d, id);
                return value ? [[id, value]] : [];
            }),
        );
    return {
        drafts: { ...pick((d) => d.text || undefined), ...now.drafts },
        draftedAt: { ...pick((d) => d.at), ...now.draftedAt },
        people: { ...pick((d) => d.people), ...now.people },
        replies: { ...pick((d) => d.reply && reference(d.reply)), ...now.replies },
        routes: { ...always((d, id) => (d.text.trim() || now.held[id] ? undefined : d.route)), ...now.routes },
        held: { ...pick((d) => (d.text.trim() ? d.route : undefined)), ...now.held },
        preferred: { ...always((d) => d.preferred), ...now.preferred },
    };
}

/** Keeps drafts, encrypted, for the next time the page opens. */
export function useKeptDrafts(session: Session): void {
    useEffect(() => watchDrafts(session), [session]);
}

/** Restores the saved drafts and saves them as they change. Returns a way to stop. */
export function watchDrafts(session: Pick<Session, "drafts" | "saveDrafts">): () => void {
    const warning = { text: "Couldn't open saved drafts. Keep this tab open while Beepette tries again." };
    let retry: ReturnType<typeof setTimeout> | undefined;
    let stop: (() => void) | undefined;
    let on = true;
    /** Reads the saved drafts, and tries again later if that fails. What was typed meanwhile wins. */
    async function load(): Promise<void> {
        let saved: Drafts;
        try {
            saved = await session.drafts();
        } catch {
            if (!on) return;
            if (!retry) useUi.setState({ toast: warning });
            retry = setTimeout(() => void load(), 2000);
            return;
        }
        if (!on) return;
        if (useUi.getState().toast === warning) useUi.setState({ toast: undefined });
        useUi.setState((s) => restored(saved, s));
        // Include edits made during the read and remove quotes from older versions.
        const merged = kept(useUi.getState());
        if (!isEqual(saved, merged)) session.saveDrafts(merged);
        stop = useUi.subscribe((s, before) => {
            if (
                s.drafts !== before.drafts ||
                s.draftedAt !== before.draftedAt ||
                s.people !== before.people ||
                s.replies !== before.replies ||
                s.routes !== before.routes ||
                s.held !== before.held ||
                s.preferred !== before.preferred
            ) {
                session.saveDrafts(kept(s));
            }
        });
    }
    void load();
    return () => {
        clearTimeout(retry);
        on = false;
        stop?.();
    };
}
