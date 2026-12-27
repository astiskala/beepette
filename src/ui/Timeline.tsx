import { ContextMenu } from "@base-ui/react/context-menu";
import { ArrowDown } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { allowedFor } from "../domain/allowed.ts";
import type { Conversation as Convo } from "../domain/inbox.ts";
import { firstNew, layoutTimeline, withoutDeleted } from "../domain/timeline.ts";
import type { Message } from "../domain/types.ts";
import { markRead } from "./actions.ts";
import { memberName, useInbox, useSnapshot, useSource, useTimeline } from "./data.ts";
import { MessageItems } from "./MessageActions.tsx";
import { hasItems, reactFast, startReply } from "./messageTools.ts";
import { Row } from "./Row.tsx";
import { focusRow, nearest } from "./rowFocus.ts";
import { useUi } from "./state.ts";
import { useTouch } from "./touch.ts";
import { noteSpot } from "./trail.ts";
import { useMessageTouch } from "./useMessageTouch.ts";
import { useNow } from "./useNow.ts";
import { rowId, useTarget } from "./useTarget.ts";
import { MenuPanel } from "./Panel.tsx";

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
        const body =
            now && (blank || now.kind === "deleted")
                ? now
                : gone.includes(reply.id)
                  ? { kind: "deleted" as const }
                  : undefined;
        if (body && body !== reply.body)
            useUi.setState((s) => ({ replies: { ...s.replies, [c.id]: { ...reply, body } } }));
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
    const [left] = useState(newest && rowId(newest));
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
    const { dir, reminders } = useInbox();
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
    /** The words that were selected when the pointer went down. */
    const pressedOn = useRef<string>(undefined);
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
    const target = useTarget(c, { ...timeline, messages }, box, leaveEnd, goToEnd);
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
    const chats = useMemo(() => new Map(c.chats.map((x) => [x.id, x])), [c.chats]);

    const places = useMemo(() => new Map(c.merged ? c.chats.map((x) => [x.id, memberName(x, c, dir)]) : []), [c, dir]);

    const older = useCallback(() => {
        if (loading) return;
        if (hidden) setExtra((n) => n + WINDOW);
        else if (hasOlder) loadOlder();
    }, [loading, hidden, hasOlder, loadOlder]);

    // Hold the message being read in place when older ones arrive above it.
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
    }, [shown, toEnd]);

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
        if (row && first)
            noteSpot({
                ...{ chatId: first.chatId, id: first.id, end: atEnd.current },
                top: row.getBoundingClientRect().top - top,
            });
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

    // One message at a time carries its buttons: the one under the pointer or with the focus.
    const [active, setActive] = useState<string>();
    const [holding, setHolding] = useState(false);
    const [menuFor, setMenuFor] = useState<Message>();
    const at = (el: EventTarget | null) => {
        const id = el instanceof Element ? el.closest<HTMLElement>("[data-msg]")?.dataset.msg : undefined;
        return shown.find((r) => rowId(r.message) === id)?.message;
    };
    const now = useNow();
    const can = (m: Message) => allowedFor(m, chats.get(m.chatId), changes === "on", now);

    /** Up and down move between messages. R replies to the one with the focus. */
    const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
        const row = e.target instanceof HTMLElement && e.target.matches("[data-msg]") ? e.target : undefined;
        if (e.target !== box.current && !row) return;
        const step = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
        const m = at(row ?? null);
        if (step) {
            const rows = [...(box.current?.querySelectorAll<HTMLElement>("[data-msg]") ?? [])];
            const next = row ? rows[rows.indexOf(row) + step] : rows.at(-1);
            if (!next) return;
            next.focus();
            e.preventDefault();
        } else if (e.key === "r" && m && !e.metaKey && !e.ctrlKey && useUi.getState().letterKeys && can(m).reply) {
            startReply(c.id, m);
            e.preventDefault();
        }
    };

    /** The message whose menu opens there. Links keep the browser's own menu. */
    const menuAt = (el: EventTarget) => {
        const m = el instanceof Element && !el.closest("a") ? at(el) : undefined;
        return m && (hasItems(m, can(m)) || (touch && can(m).react)) ? m : undefined;
    };
    /** What a long press or a right click landed on. */
    const pressed = useRef<Message>(undefined);

    const touch = useTouch();
    const touches = useMessageTouch({
        convo: c.id,
        at,
        canReply: (m) => can(m).reply,
        onDouble: (m) => reactFast(source, m, can(m).react, chats.get(m.chatId)),
    });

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
                aria-label={`Messages with ${c.name}`}
                className="min-h-0 flex-1 overflow-y-auto px-4 pb-3 [overflow-anchor:none] [scrollbar-width:thin] sm:px-6"
            >
                {target.searching && (
                    <div className="sticky top-3 z-20 flex h-0 justify-center">
                        <p
                            role="status"
                            className="flex h-9 items-center gap-2 rounded-lg border border-line bg-page pr-1 pl-3 text-sm shadow-lg"
                        >
                            Going back to that message
                            <button
                                type="button"
                                className="rounded-md px-2 py-1 font-medium hover:bg-hover"
                                onClick={() => useUi.setState({ target: undefined })}
                            >
                                Stop
                            </button>
                        </p>
                    </div>
                )}
                <ContextMenu.Root onOpenChange={(open) => open && setMenuFor(pressed.current)}>
                    <ContextMenu.Trigger
                        ref={content}
                        // Android reports a long press as a right click. For Safari the menu counts the time itself.
                        onTouchStart={(e) => {
                            pressed.current = menuAt(e.target);
                            if (!pressed.current) e.preventBaseUIHandler();
                        }}
                        onContextMenu={(e) => {
                            const words = getSelection()?.toString();
                            // Safari selects the word under a right click by itself, which isn't the person's choice.
                            const chosen = !!words && (pressedOn.current ?? words) === words;
                            pressedOn.current = undefined;
                            pressed.current = chosen ? undefined : menuAt(e.target);
                            if (!pressed.current) {
                                e.preventBaseUIHandler();
                                return;
                            }
                            if (words) getSelection()?.removeAllRanges();
                            setMenuFor(pressed.current);
                        }}
                        onPointerDownCapture={() => {
                            pressedOn.current = getSelection()?.toString() ?? "";
                        }}
                        {...touches}
                        onPointerLeave={() => !holding && setActive(undefined)}
                        className="@container mx-auto flex min-h-full max-w-3xl flex-col justify-end"
                    >
                        <div className="grid h-12 shrink-0 place-items-center text-xs text-soft">
                            {loading ? (
                                "Loading older messages"
                            ) : hidden || hasOlder ? (
                                <button
                                    type="button"
                                    className="rounded-md px-2 py-1 hover:bg-hover hover:text-ink"
                                    onClick={older}
                                >
                                    {failed ? "Couldn't load older messages. Try again" : "Show older messages"}
                                </button>
                            ) : all.length ? (
                                "Start of this chat"
                            ) : (
                                "No messages here"
                            )}
                        </div>
                        {shown.map((row, i) => {
                            const id = rowId(row.message);
                            const about = active === id || (c.merged && (row.networkChanged || row.newDay));
                            return (
                                <Row
                                    key={id}
                                    {...row}
                                    startsRun={row.startsRun || row.message === fresh}
                                    endsRun={row.endsRun || (!!fresh && shown[i + 1]?.message === fresh)}
                                    convo={c.id}
                                    chat={about ? chats.get(row.message.chatId) : undefined}
                                    dir={dir}
                                    remindAt={reminders.get(row.message.id)}
                                    allowed={can(row.message)}
                                    merged={c.merged}
                                    group={c.group}
                                    place={places.get(row.message.chatId)}
                                    fresh={row.message === fresh}
                                    found={target.id === id}
                                    active={active === id}
                                    holding={holding}
                                    swipes={touch}
                                    onActive={setActive}
                                    onHold={setHolding}
                                />
                            );
                        })}
                    </ContextMenu.Trigger>
                    <MenuPanel atPointer>
                        {menuFor && (
                            <MessageItems
                                convo={c.id}
                                m={menuFor}
                                place={places.get(menuFor.chatId)}
                                can={can(menuFor)}
                            />
                        )}
                    </MenuPanel>
                </ContextMenu.Root>
            </div>
            {away && <Latest newest={messages.at(-1)} onClick={toLatest} />}
        </div>
    );
}
