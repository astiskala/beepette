import { useContext, useEffect, useRef } from "react";
import { cameBack, isDue, placesNow, type ArchiveRules, type Places } from "../domain/autoArchive.ts";
import type { Conversation } from "../domain/inbox.ts";
import type { Source } from "../source/source.ts";
import { archiveQuietly, canChange } from "./actions.ts";
import { useSnapshot, useSource, type Inbox } from "./data.ts";
import { SessionContext } from "./session.ts";
import { omit, useUi, type UiState } from "./state.ts";

/** Long enough for the first news after connecting to be read. */
const FIRST = 5_000;
const EVERY = 60_000;

/** Whether the person is in the middle of something in a conversation. */
function inUse(c: Conversation, s: UiState): boolean {
    const focused = document.activeElement?.closest<HTMLElement>("[data-chat]")?.dataset.chat;
    return (
        s.selected === c.id ||
        // Its row would vanish from under the keyboard.
        focused === c.id ||
        !!s.drafts[c.id]?.trim() ||
        !!s.replies[c.id] ||
        !!s.edits[c.id] ||
        !!s.attached[c.id]?.length ||
        !!s.reading[c.id] ||
        !!s.preparingVoice[c.id]
    );
}

/** Whether a message of the person's still waits, or the newest one didn't arrive. They have to see that. */
const hasUnsent = (source: Source, c: Conversation): boolean =>
    c.chats.some(({ id }) => {
        const { messages } = source.page(id);
        const newest = messages.findLast((m) => m.mine)?.delivery;
        return messages.some((m) => m.queuedId) || (!!newest && ["sending", "failed", "unknown"].includes(newest));
    });

/** The conversations that these rules would archive now. */
export function dueNow(source: Source, all: readonly Conversation[], rules: ArchiveRules): Conversation[] {
    const ui = useUi.getState();
    const now = Date.now();
    return all.filter((c) => isDue(c, rules, now, ui.returned[c.id]) && !inUse(c, ui) && !hasUnsent(source, c));
}

/** The rules the person set. Both are off until then. */
const rulesOf = ({ archiveAnswered, archiveQuiet }: UiState): ArchiveRules => ({
    answered: archiveAnswered,
    quiet: archiveQuiet,
});

/** Archives chats by the person's rules while the page is open. Does nothing until they set one. */
export function useAutoArchive(inbox: Inbox): void {
    const source = useSource();
    const live = useSnapshot().status.kind === "live" && canChange(source);
    // A draft from last time keeps its chat in the inbox, so they have to be back first.
    const session = useContext(SessionContext);
    const ui = useUi();
    const ready = !session || ui.remembered;
    const { answered, quiet } = rulesOf(ui);
    const on = answered > 0 || quiet > 0;
    const latest = useRef(inbox.all);
    const places = useRef<Places>(new Map());
    /** The one being archived, or that failed. If it comes back, that wasn't the person. */
    const trying = useRef(new Set<string>());

    useEffect(() => {
        latest.current = inbox.all;
        const now = placesNow(inbox.all);
        const back = cameBack(places.current, now).filter((id) => !trying.current.delete(id));
        places.current = now;
        const { returned, set } = useUi.getState();
        const over = inbox.all.filter((c) => c.lastActivity > (returned[c.id] ?? Infinity)).map((c) => c.id);
        if (!over.length && !(on && back.length)) return;
        const left = over.reduce(omit, returned);
        set({ returned: on ? { ...left, ...Object.fromEntries(back.map((id) => [id, Date.now()])) } : left });
    }, [inbox.all, on]);

    useEffect(() => {
        if (!on || !live || !ready) return;
        let stopped = false;
        let busy = false;
        /** One at a time, and each looked at again right before, because a message can arrive meanwhile. */
        const pass = async () => {
            if (busy) return;
            busy = true;
            trying.current.clear();
            for (const { id } of dueNow(source, latest.current, { answered, quiet })) {
                const c = latest.current.find((x) => x.id === id);
                if (stopped) break;
                if (!c || !dueNow(source, [c], { answered, quiet }).length) continue;
                trying.current.add(id);
                // The next round tries again. Going on would only repeat the failure for every chat.
                if (!(await archiveQuietly(source, c))) break;
                trying.current.delete(id);
            }
            busy = false;
        };
        const first = setTimeout(() => void pass(), FIRST);
        const timer = setInterval(() => void pass(), EVERY);
        return () => {
            stopped = true;
            clearTimeout(first);
            clearInterval(timer);
        };
    }, [source, on, live, ready, answered, quiet]);
}
