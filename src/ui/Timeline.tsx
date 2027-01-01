import { ArrowDown } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { Conversation as Convo } from "../domain/inbox.ts";
import { threadsIn } from "../domain/threads.ts";
import { firstNew, layoutTimeline, withoutDeleted } from "../domain/timeline.ts";
import type { Message } from "../domain/types.ts";
import { markRead } from "./actions.ts";
import { Waiting } from "./bits.tsx";
import { useSnapshot, useSource, useTimeline } from "./data.ts";
import { startReply } from "./messageTools.ts";
import { Rows } from "./Rows.tsx";
import { ComingMessages } from "./FirstLoad.tsx";
import { canForward } from "./forwarding.ts";
import { focusRow, messageAt, moveFocus, nearest } from "./rowFocus.ts";
import { Seeking } from "./Seeking.tsx";
import { useUi } from "./state.ts";
import { openThread, replyInThread } from "./threads.ts";
import { noteSpot } from "./trail.ts";
import { useAllowed } from "./useAllowed.ts";
import { useCatchUp } from "./useCatchUp.ts";
import { useJump } from "./useJump.ts";
import { rowId, useTarget } from "./useTarget.ts";

/**
 * Keeps the quote above a reply in step with the message it answers. The words come from the chat, and go when the
 * message does.
 */
function useForgetQuote(c: Convo, messages: Message[], gone: string[]): void {
    const reply = useUi((s) => s.replies[c.id]);
    useEffect(() => {
        if (!reply || reply.body.kind === "deleted") return;
        const now = messages.find((m) => m.id === reply.id)?.body;
        const blank = reply.body.kind === "text" && !reply.body.text;
        const left = gone.includes(reply.id) ? { kind: "deleted" as const } : undefined;
        const body = now && (blank || now.kind === "deleted") ? now : left;
        if (body && body !== reply.body) {
            useUi.setState((s) => ({ replies: { ...s.replies, [c.id]: { ...reply, body } } }));
        }
    }, [c.id, reply, messages, gone]);
}

/** The messages to show, without the deleted ones if the person doesn't want to see where those were. */
function useWanted(all: Message[]): Message[] {
    const showDeleted = useUi((s) => s.showDeleted);
    const target = useUi((s) => s.target);
    return useMemo(() => {
        const to = target && rowId(target);
        return showDeleted ? all : withoutDeleted(all, (m) => rowId(m) === to);
    }, [all, showDeleted, target]);
}

/** Whether a message is still on its way out. */
const isLeaving = (m: Message) => m.queuedId !== undefined || m.delivery === "sending";

/** How many messages to draw at first, and how many more each time the person goes further back. */
const WINDOW = 200;

/** The way back to the end of a chat, which also says when something arrived there. */
function Latest({ newest, onClick }: { newest: Message | undefined; onClick: () => void }) {
    const [left] = useState(() => newest && rowId(newest));
    const arrived = !!newest && !newest.mine && rowId(newest) !== left;
    return (
        <>
            <button
                type="button"
                onClick={onClick}
                className="absolute right-4 bottom-3 z-20 flex h-9 items-center gap-1.5 rounded-lg border border-edge bg-page px-3 text-sm font-medium shadow-lg hover:bg-hover sm:right-6"
            >
                <ArrowDown size={15} /> {arrived ? "New messages" : "Latest"}
            </button>
            <span role="status" className="sr-only">
                {arrived && "New messages below"}
            </span>
        </>
    );
}

/** The messages of a chat. Keeps its place while older ones load, and stays at the end when new ones come. */
export function Timeline({ c }: { c: Convo }) {
    const source = useSource();
    const timeline = useTimeline(c);
    const { messages: all, hasOlder, loading, failed, blank, gone, loadOlder } = timeline;
    const messages = useWanted(all);
    const [extra, setExtra] = useState(0);
    const box = useRef<HTMLDivElement>(null);
    const content = useRef<HTMLDivElement>(null);
    const atEnd = useRef(true);
    const sent = useRef<string>(undefined);
    const anchor = useRef<{ id: string; top: number } | undefined>(undefined);
    const last = useRef({ top: 0, range: 0 });
    /** More than a screen from the newest message. */
    const [away, setAway] = useState(false);
    const focused = useRef<string[] | undefined>(undefined);
    const toEnd = useCallback((el: HTMLElement) => {
        el.scrollTop = el.scrollHeight;
        last.current = { top: el.scrollTop, range: el.scrollHeight - el.clientHeight };
    }, []);
    const leaveEnd = useCallback(() => {
        atEnd.current = false;
        anchor.current = undefined;
    }, []);
    const goToEnd = useCallback(() => {
        atEnd.current = true;
        if (box.current) toEnd(box.current);
    }, [toEnd]);
    useForgetQuote(c, all, gone);
    const look = useUi((s) => `${s.textSize} ${s.density}`);
    const target = useTarget(c, { ...timeline, messages }, box, leaveEnd, goToEnd);
    useJump(
        c,
        useMemo(() => ({ ...timeline, messages }), [timeline, messages]),
    );
    useCatchUp(c);
    // A search result far back widens the window, with some messages above it.
    const size = Math.max(WINDOW + extra, target.index < 0 ? 0 : messages.length - target.index + 20);
    const shown = useMemo(() => layoutTimeline(messages).slice(-size), [messages, size]);
    const opened = useUi((s) => s.unreadAtOpen);
    const fresh = useMemo(() => {
        const first = opened && firstNew(all, opened.unread, opened.until);
        // The count includes messages deleted since, so the line can belong to one that isn't shown.
        return first && all.slice(all.indexOf(first)).find((m) => messages.includes(m));
    }, [all, messages, opened]);
    const hidden = messages.length > shown.length;
    const threads = useMemo(() => threadsIn(all), [all]);

    const older = useCallback(() => {
        if (loading) return;
        if (hidden) setExtra((n) => n + WINDOW);
        else if (hasOlder) loadOlder();
    }, [loading, hidden, hasOlder, loadOlder]);

    // Hold the message being read in place when older ones arrive above it, or all of them change in size.
    useLayoutEffect(() => {
        const el = box.current;
        if (!el) return;
        const newest = shown.at(-1)?.message;
        // Someone who sends a message wants to see it, wherever they were.
        if (newest && newest.id !== sent.current && isLeaving(newest)) {
            sent.current = newest.id;
            atEnd.current = true;
        }
        if (atEnd.current) toEnd(el);
        else if (anchor.current) {
            const row = el.querySelector<HTMLElement>(`[data-msg="${CSS.escape(anchor.current.id)}"]`);
            if (row) el.scrollTop += row.getBoundingClientRect().top - anchor.current.top;
        }
        // A message that goes away takes the focus with it, and the keyboard would start again at the top of the page.
        const [own] = focused.current ?? [];
        const lost = own !== undefined && !shown.some((r) => rowId(r.message) === own);
        if (lost && document.activeElement === document.body) focusRow(focused.current ?? []);
    }, [shown, look, toEnd]);

    useEffect(() => {
        const el = box.current;
        if (!el) return;
        const keep = new ResizeObserver(() => {
            if (atEnd.current) toEnd(el);
        });
        keep.observe(el);
        // A reaction or a loaded file can make the last message taller.
        if (content.current) keep.observe(content.current);
        return () => keep.disconnect();
    }, [toEnd]);

    const onScroll = () => {
        const el = box.current;
        if (!el) return;
        // A scroll is reported late, and the browser makes some by itself when the space changes. Only a move up in the
        // same space is the person's.
        const now = { top: el.scrollTop, range: el.scrollHeight - el.clientHeight };
        const left = now.top < last.current.top && now.range === last.current.range;
        last.current = now;
        atEnd.current = now.range - now.top < 40 || (atEnd.current && !left);
        setAway(!atEnd.current && now.range - now.top > el.clientHeight);
        const top = el.getBoundingClientRect().top;
        const row = [...el.querySelectorAll<HTMLElement>("[data-msg]")].find(
            (r) => r.getBoundingClientRect().bottom > top,
        );
        if (row) anchor.current = { id: row.dataset.msg ?? "", top: row.getBoundingClientRect().top };
        const first = at(row ?? null);
        if (row && first) {
            noteSpot({
                chatId: first.chatId,
                id: first.id,
                end: atEnd.current,
                top: row.getBoundingClientRect().top - top,
            });
        }
        if (el.scrollTop < 300 && !failed) older();
        read();
    };

    // A short page has no scroll bar to trigger the next load.
    useEffect(() => {
        const el = box.current;
        if (el && !failed && !hidden && hasOlder && (blank || el.scrollHeight < el.clientHeight + 300)) older();
    }, [shown, failed, hidden, hasOlder, blank, older]);

    // Reading means the newest message is on screen in a window that's in front. One try per message.
    const { changes, status } = useSnapshot();
    const tried = useRef<number>(undefined);
    const read = useCallback(() => {
        if (changes !== "on" || status.kind !== "live" || !c.unread || !atEnd.current || !document.hasFocus()) return;
        if (tried.current === c.lastActivity) return;
        tried.current = c.lastActivity;
        markRead(source, c);
    }, [source, c, changes, status.kind]);
    useEffect(() => {
        read();
        window.addEventListener("focus", read);
        return () => window.removeEventListener("focus", read);
    }, [read]);

    const at = (el: EventTarget | null) => messageAt(shown, el);
    const can = useAllowed(c);

    /** What the keys do to the message that has the focus. */
    const keysOf = (row: HTMLElement, m: Message): Record<string, (() => void) | false> => {
        const { reply, react, remove, thread } = can(m);
        const forward = changes === "on" && canForward(m);
        const leads = m.thread !== undefined || threads.has(rowId(m));
        const ask = remove && (() => useUi.setState({ removing: m }));
        const letters = useUi.getState().letterKeys && {
            // Not F alone, which shows the unread chats: a message also has the focus after going to it from a list.
            "shift+f": () => forward && useUi.setState({ forwarding: m }),
            r: reply && (() => startReply(c.id, m)),
            t: leads ? () => openThread(m) : thread && (() => replyInThread(m)),
            "+": react && (() => row.querySelector<HTMLElement>("[data-react]")?.click()),
        };
        // A Mac's Delete key is what others call Backspace.
        return { Delete: ask, Backspace: ask, ...letters };
    };

    /** Up and down move between messages. The other keys are for the one with the focus. */
    const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
        const row = e.target instanceof HTMLElement && e.target.matches("[data-msg]") ? e.target : undefined;
        if (!box.current || (e.target !== box.current && !row)) return;
        const m = at(row ?? null);
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        const isLetter = /^[a-z]$/i.test(e.key);
        const key = isLetter ? (e.shiftKey ? "shift+" : "") + e.key.toLowerCase() : e.key;
        const run = row && m && keysOf(row, m)[key];
        if (run) run();
        else if (!moveFocus(box.current, row ?? box.current, e.key)) return;
        e.preventDefault();
    };

    const toLatest = () => {
        const el = box.current;
        if (!el) return;
        goToEnd();
        setAway(false);
        // The button goes away, so the focus needs another place.
        el.focus({ preventScroll: true });
        read();
    };

    return (
        <div className="relative flex min-h-0 flex-1 flex-col">
            <div
                ref={box}
                onScroll={onScroll}
                onKeyDown={onKeyDown}
                onFocus={(e) => {
                    const id = e.target.closest<HTMLElement>("[data-msg]")?.dataset.msg;
                    focused.current = id === undefined ? undefined : nearest(id);
                }}
                onBlur={(e) => {
                    if (e.relatedTarget) focused.current = undefined;
                }}
                tabIndex={0}
                role="log"
                aria-live="off"
                aria-busy={loading}
                aria-label={`Messages with ${c.name}`}
                className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 [overflow-anchor:none] [scrollbar-width:thin] sm:px-6"
            >
                <Seeking c={c} message={target.searching} oldest={messages[0]} />
                <Rows
                    c={c}
                    rows={shown}
                    can={can}
                    fresh={fresh}
                    found={target.id}
                    threads={threads}
                    content={content}
                    className="mx-auto flex min-h-full max-w-3xl flex-col justify-end"
                >
                    <div className="grid h-12 shrink-0 place-items-center text-xs text-soft">
                        {loading && (
                            <span className="late">
                                <Waiting>Loading older messages</Waiting>
                            </span>
                        )}
                        {!loading && (hidden || hasOlder) && (
                            <button
                                type="button"
                                className="rounded-md px-2 py-1 hover:bg-hover hover:text-ink"
                                onClick={older}
                            >
                                {failed ? "Couldn't load older messages. Try again" : "Show older messages"}
                            </button>
                        )}
                        {!loading && !hidden && !hasOlder && (all.length ? "Start of this chat" : "No messages here")}
                    </div>
                    {loading && !all.length && <ComingMessages />}
                </Rows>
            </div>
            {away && <Latest newest={messages.at(-1)} onClick={toLatest} />}
        </div>
    );
}
