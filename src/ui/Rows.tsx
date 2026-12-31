import { ContextMenu } from "@base-ui/react/context-menu";
import { useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import type { Allowed } from "../domain/allowed.ts";
import type { Conversation } from "../domain/inbox.ts";
import { threadId, type Thread } from "../domain/threads.ts";
import type { TimelineRow } from "../domain/timeline.ts";
import type { Message } from "../domain/types.ts";
import { memberName, useInbox, useSource } from "./data.ts";
import { MessageItems } from "./MessageActions.tsx";
import { hasItems, reactFast } from "./messageTools.ts";
import { MenuPanel } from "./Panel.tsx";
import { Row } from "./Row.tsx";
import { messageAt } from "./rowFocus.ts";
import { useTouch } from "./touch.ts";
import { useMessageTouch } from "./useMessageTouch.ts";
import { rowId } from "./useTarget.ts";

/** The messages to draw, and what is special about some of them. */
interface Props {
    c: Conversation;
    rows: TimelineRow[];
    can: (m: Message) => Allowed;
    /** The first message that is new. */
    fresh?: Message | undefined;
    /** The message that a search led to. */
    found?: string | undefined;
    /** The threads that these messages started. Missing within a thread. */
    threads?: Map<string, Thread>;
    /** The element that grows with the messages. */
    content?: RefObject<HTMLDivElement | null>;
    className?: string;
    /** What stands above them. */
    children?: ReactNode;
}

/** Messages with everything that can be done to them, in the chat and in a thread. */
export function Rows({ c, rows, can, fresh, found, threads, content, className = "", children }: Props) {
    const source = useSource();
    const { dir, reminders } = useInbox();
    const chats = useMemo(() => new Map(c.chats.map((x) => [x.id, x])), [c.chats]);
    const places = useMemo(() => new Map(c.merged ? c.chats.map((x) => [x.id, memberName(x, c, dir)]) : []), [c, dir]);
    // One message at a time carries its buttons: the one under the pointer or with the focus.
    const [active, setActive] = useState<string>();
    const [holding, setHolding] = useState(false);
    const [menuFor, setMenuFor] = useState<Message>();
    /** What a long press or a right click landed on. */
    const pressed = useRef<Message>(undefined);
    /** The words that were selected when the pointer went down. */
    const pressedOn = useRef<string>(undefined);
    const inside = !threads;
    const touch = useTouch();
    const at = (el: EventTarget | null) => messageAt(rows, el);
    const touches = useMessageTouch({
        convo: c.id,
        at,
        canReply: (m) => can(m).reply,
        onDouble: (m) => reactFast(source, m, can(m).react, chats.get(m.chatId)),
    });
    /** Whether a message started a thread or is in one. */
    const threaded = (m: Message) => m.thread !== undefined || !!threads?.has(threadId(m.chatId, m.id));
    const placeInThread = (m: Message) => {
        if (inside) return "inside";
        return threaded(m) ? "leads to one" : undefined;
    };

    /** The message whose menu opens there. Links keep the browser's own menu. */
    const menuAt = (el: EventTarget) => {
        const m = el instanceof Element && !el.closest("a") ? at(el) : undefined;
        return m && (hasItems(m, can(m), inside || threaded(m)) || (touch && can(m).react)) ? m : undefined;
    };

    return (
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
                className={`message-text @container ${className}`}
            >
                {children}
                {rows.map((row, i) => {
                    const id = rowId(row.message);
                    const about = active === id || (c.merged && (row.networkChanged || row.newDay));
                    return (
                        <Row
                            key={id}
                            {...row}
                            startsRun={row.startsRun || row.message === fresh}
                            endsRun={row.endsRun || (!!fresh && rows[i + 1]?.message === fresh)}
                            convo={c.id}
                            chat={about ? chats.get(row.message.chatId) : undefined}
                            dir={dir}
                            remindAt={reminders.get(row.message.id)}
                            allowed={can(row.message)}
                            merged={c.merged}
                            group={c.group}
                            place={places.get(row.message.chatId)}
                            fresh={row.message === fresh}
                            found={found === id}
                            active={active === id}
                            holding={holding}
                            swipes={touch && !inside}
                            thread={threads?.get(threadId(row.message.chatId, row.message.id))}
                            inThread={inside}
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
                        thread={placeInThread(menuFor)}
                    />
                )}
            </MenuPanel>
        </ContextMenu.Root>
    );
}
