/** @file The chats of the list, as rows and as pinned pictures, with what a press, a click or their menu does. */

import { ContextMenu } from "@base-ui/react/context-menu";
import { AlarmClock, BellOff, ListChecks, TriangleAlert } from "lucide-react";
import type { MouseEvent, ReactElement } from "react";
import { isUnread, type Conversation } from "../domain/inbox.ts";
import { standingIn } from "../domain/standing.ts";
import { partsOf } from "../domain/threads.ts";
import { open } from "./actions.ts";
import { ConversationFace } from "./bits.tsx";
import { bulkActions } from "./bulk.ts";
import { chatActions, type ChatAction } from "./chatActions.ts";
import { useSnapshot, useSource } from "./data.ts";
import { useDraftOf } from "./draftList.ts";
import { DiscardDraft, DraftRow } from "./DraftRows.tsx";
import { dueTime, listTime, reminderText } from "./format.ts";
import { MAC } from "./keys.ts";
import { MenuPanel } from "./Panel.tsx";
import { Tick } from "./PickBar.tsx";
import { pickedOf, pickTo, toggle, usePicking } from "./picking.ts";
import { useUi } from "./state.ts";
import { Reached } from "./Status.tsx";
import { RequestRow } from "./RequestRows.tsx";
import { usePinDrag } from "./usePinDrag.ts";

/**
 * The menu that opens on a chat in the list with a right click or a long press. On a picked chat it is for all that are
 * picked.
 */
function RowMenu({ c, order, children }: { c: Conversation; order: Conversation[]; children: ReactElement }) {
    const source = useSource();
    const letterKeys = useUi((s) => s.letterKeys);
    const picked = usePicking((s) => !!s.ids?.has(c.id) && !s.busy);
    if (useSnapshot().changes !== "on") return children;
    const items: Pick<ChatAction, "icon" | "label" | "key" | "danger" | "run">[] = picked
        ? bulkActions(source, pickedOf(order))
        : [{ icon: ListChecks, label: "Select", key: "X", run: () => toggle(c.id) }, ...chatActions(source, c, order)];
    return (
        <ContextMenu.Root>
            <ContextMenu.Trigger render={children} />
            <MenuPanel atPointer>
                {items.map((i) => (
                    <ContextMenu.Item
                        key={i.label}
                        className={`pick menu-item ${i.danger ? "text-danger" : ""}`}
                        onClick={i.run}
                    >
                        <i.icon size={15} className={i.danger ? "" : "text-soft"} />
                        <span className="flex-1">{i.label}</span>
                        {i.key && letterKeys && <kbd className="key touch:hidden">{i.key}</kbd>}
                    </ContextMenu.Item>
                ))}
            </MenuPanel>
        </ContextMenu.Root>
    );
}

/** Whether a click only ends the long press that opened the menu. */
const pressed = (e: MouseEvent<HTMLElement>) => e.currentTarget.dataset.popupOpen !== undefined;

/**
 * What a click on a chat does. It opens the chat, or picks it while chats are being picked. Ctrl or Cmd picks it at any
 * time, and Shift picks up to it.
 */
function usePress(c: Conversation, order: Conversation[], thenDo?: () => void) {
    const source = useSource();
    const can = useSnapshot().changes === "on";
    const picks = usePicking((s) => !!s.ids);
    const on = usePicking((s) => !!s.ids?.has(c.id));
    const onClick = (e: MouseEvent<HTMLElement>) => {
        if (pressed(e)) return;
        if (can && e.shiftKey) pickTo(order, c.id, useUi.getState().selected);
        else if (picks || (can && (MAC ? e.metaKey : e.ctrlKey))) toggle(c.id);
        else {
            open(source, c);
            thenDo?.();
        }
    };
    return { on, picks, press: { onClick, ...(picks ? { role: "checkbox", "aria-checked": on } : {}) } };
}

/** How much is unread, or a dot for a chat that was marked as unread by hand. */
function Count({ c }: { c: Conversation }) {
    if (!isUnread(c)) return null;
    const tone = c.muted ? "bg-hover text-soft" : "bg-accent text-on-accent";
    if (!c.unread) return <span className={`size-2.5 rounded-full ${tone}`} aria-label="Marked unread" role="img" />;
    return (
        <span
            className={`min-w-4.5 rounded-full px-1.5 text-center text-xs leading-4.5 font-semibold ${tone}`}
            aria-label={`${c.unread} unread`}
            role="img"
        >
            {c.mentions ? "@" : ""}
            {c.unread > 99 ? "99+" : c.unread}
        </span>
    );
}

/** When Beeper reminds the person of a chat, which can only be changed there. */
function Marks({ c }: { c: Conversation }) {
    if (!c.remindAt) return null;
    const label = reminderText(c.remindAt);
    return (
        <span title={label} className="shrink-0 self-center text-soft">
            <AlarmClock size={12} role="img" aria-label={label} />
        </span>
    );
}

/** How far the person's own message got, if the row shows one. */
function Sent({ c }: { c: Conversation }) {
    const { outbox = [] } = useSnapshot();
    const [{ id }] = c.chats;
    if (!c.progress) return null;
    const { seen } = c.progress;
    return (
        <span className="shrink-0 text-soft">
            <Reached {...(seen && { seen })} standing={standingIn(id, c.progress, outbox)} group={c.group} />
        </span>
    );
}

/** One chat in the list, with its last message or draft. */
export function ChatRow({ c, order }: { c: Conversation; order: Conversation[] }) {
    const { on, picks, press } = usePress(c, order);
    const active = useUi((s) => s.selected === c.id);
    const { text: draft } = useDraftOf(c);
    const blocked = c.chats.every((x) => x.route.state !== "clear");
    return (
        <RowMenu c={c} order={order}>
            <button
                type="button"
                data-chat={c.id}
                aria-current={active || undefined}
                {...press}
                className="swipe-moves flex h-(--row) w-full items-center gap-3.5 pick rounded-lg touch:active:bg-hover px-2.5 text-left hover:bg-hover aria-[current]:bg-tint"
            >
                {picks && <Tick on={on} />}
                <ConversationFace c={c} size={38} />
                <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-2">
                        <span title={c.name} className={`truncate ${isUnread(c) ? "font-semibold" : "font-medium"}`}>
                            {c.name}
                        </span>
                        {c.muted && <BellOff size={12} className="shrink-0 self-center text-soft" aria-label="Muted" />}
                        <Marks c={c} />
                        <span
                            className={`ml-auto shrink-0 text-xs tabular-nums ${isUnread(c) && !c.muted ? "font-medium text-accent" : "text-soft"}`}
                        >
                            {c.snoozedUntil ? `Until ${dueTime(c.snoozedUntil)}` : listTime(c.lastActivity)}
                        </span>
                    </span>
                    <span className="flex items-center gap-2">
                        {blocked && (
                            <TriangleAlert size={13} className="shrink-0 text-danger" aria-label="Network unclear" />
                        )}
                        <span
                            className={`flex-1 truncate text-sm ${isUnread(c) && !c.muted ? "text-ink" : "text-soft"}`}
                        >
                            {draft && !active ? (
                                <>
                                    <span className="font-semibold text-accent">Draft:</span> {draft}
                                </>
                            ) : (
                                c.preview
                            )}
                        </span>
                        {(!draft || active) && <Sent c={c} />}
                        <Count c={c} />
                    </span>
                </span>
            </button>
        </RowMenu>
    );
}

/**
 * One chat in the list of drafts. A draft in a thread opens with the thread. While chats are picked, a press can't
 * discard a draft by mistake.
 */
export function DraftedChat({ c, order }: { c: Conversation; order: Conversation[] }) {
    const thread = partsOf(useDraftOf(c).id);
    const { on, picks, press } = usePress(
        c,
        order,
        thread && (() => useUi.setState({ thread: { ...thread, from: thread.root } })),
    );
    return (
        <>
            <RowMenu c={c} order={order}>
                <DraftRow c={c} tick={picks && <Tick on={on} />} {...press} />
            </RowMenu>
            {!picks && <DiscardDraft c={c} order={order} />}
        </>
    );
}

/** One chat in the list of requests. */
export function RequestedChat({ c, order }: { c: Conversation; order: Conversation[] }) {
    const { on, picks, press } = usePress(c, order);
    return (
        <RowMenu c={c} order={order}>
            <RequestRow c={c} tick={picks && <Tick on={on} />} count={<Count c={c} />} {...press} />
        </RowMenu>
    );
}

/** A pinned chat, shown as a picture above the list. */
export function PinnedChat({ c, pins, order }: { c: Conversation; pins: Conversation[]; order: Conversation[] }) {
    const { on, picks, press } = usePress(c, order);
    const active = useUi((s) => s.selected === c.id);
    const drag = usePinDrag(c, pins, picks);
    return (
        <RowMenu c={c} order={order}>
            <button
                type="button"
                data-chat={c.id}
                aria-current={active || undefined}
                title={c.name}
                {...press}
                {...drag}
                className="data-[over]:bg-tint pick-under flex w-1/4 min-w-0 flex-col items-center gap-2 rounded-xl px-1 pt-2.5 pb-2 hover:bg-hover aria-[current]:bg-tint"
            >
                <ConversationFace c={c} size={44} />
                {picks && <Tick on={on} className="absolute top-9 left-[max(4px,calc(50%-28px))]" />}
                <span className="absolute top-1 left-[max(2px,calc(50%-30px))] flex">
                    <Marks c={c} />
                </span>
                <span className="absolute top-1 right-[max(2px,calc(50%-30px))] flex rounded-full ring-panel not-empty:ring-2">
                    <Count c={c} />
                </span>
                <span
                    className={`line-clamp-2 w-full text-center text-xs leading-3.5 wrap-anywhere ${isUnread(c) ? "font-semibold" : ""}`}
                >
                    {c.name}
                </span>
            </button>
        </RowMenu>
    );
}
