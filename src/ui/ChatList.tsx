import { ContextMenu } from "@base-ui/react/context-menu";
import { useVirtualizer } from "@tanstack/react-virtual";
import { AlarmClock, BellOff, Search, TriangleAlert } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactElement } from "react";
import { isUnread, listFor, type Conversation, type View } from "../domain/inbox.ts";
import { open } from "./actions.ts";
import { ConversationFace } from "./bits.tsx";
import { chatActions } from "./chatActions.ts";
import { useInbox, useList, useSnapshot, useSource } from "./data.ts";
import { Divider } from "./Divider.tsx";
import { useDraftText } from "./draftList.ts";
import { DiscardDraft, DraftRow, DraftsHead } from "./DraftRows.tsx";
import { dueTime, listTime, reminderText } from "./format.ts";
import { MOD } from "./keys.ts";
import { FilterMenu } from "./FilterMenu.tsx";
import { filterName } from "./filters.ts";
import { ComingRows, FirstLoad } from "./FirstLoad.tsx";
import { useLayout } from "./layout.ts";
import { Outbox } from "./Outbox.tsx";
import { useUi } from "./state.ts";
import { SwipeWays } from "./ChatSwipe.tsx";
import { useChatSwipe } from "./useChatSwipe.ts";
import { usePinDrag } from "./usePinDrag.ts";
import { ViewSwitcher } from "./ViewSwitcher.tsx";
import { MenuPanel } from "./Panel.tsx";

/** What an empty list says: a title, and what would show there. */
const EMPTY: Record<View, [string, string]> = {
    inbox: ["Inbox is clear", "New messages bring chats back here."],
    unread: ["You're all caught up", "Unread chats show here."],
    low: ["No low priority chats", "Chats you move to low priority show here."],
    snoozed: ["Nothing snoozed", "Chats you snooze in Beeper wait here until their time is up."],
    requests: ["No requests", "People you haven't written with yet show here."],
    archive: ["Nothing archived", "Archived chats show here until something new arrives."],
    outbox: ["Nothing is waiting", "Messages that haven't arrived show here."],
};
/** The height of a row in pixels. */
const ROW = 60;
/** The height of a row that also says where its draft goes. */
const DRAFT_ROW = 78;

/** The menu that opens on a chat in the list with a right click or a long press. */
function RowMenu({ c, order, children }: { c: Conversation; order: Conversation[]; children: ReactElement }) {
    const source = useSource();
    const letterKeys = useUi((s) => s.letterKeys);
    if (useSnapshot().changes !== "on") return children;
    const items = chatActions(source, c, order);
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
                        {i.key && letterKeys && <span className="text-xs text-soft touch:hidden">{i.key}</span>}
                    </ContextMenu.Item>
                ))}
            </MenuPanel>
        </ContextMenu.Root>
    );
}

/** Whether a click only ends the long press that opened the menu. */
const pressed = (e: MouseEvent<HTMLElement>) => e.currentTarget.dataset.popupOpen !== undefined;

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

/** One chat in the list, with its last message or draft. */
function Row({ c, order }: { c: Conversation; order: Conversation[] }) {
    const source = useSource();
    const active = useUi((s) => s.selected === c.id);
    const draft = useDraftText(c.id);
    const blocked = c.chats.every((x) => x.route.state !== "clear");
    return (
        <RowMenu c={c} order={order}>
            <button
                type="button"
                data-chat={c.id}
                aria-current={active || undefined}
                onClick={(e) => !pressed(e) && open(source, c)}
                className="swipe-moves flex h-14.5 w-full items-center gap-3.5 pick rounded-lg touch:active:bg-hover px-2.5 text-left hover:bg-hover aria-[current]:bg-tint"
            >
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
                        <Count c={c} />
                    </span>
                </span>
            </button>
        </RowMenu>
    );
}

/** A pinned chat, shown as a picture above the list. */
function Pinned({ c, pins, order }: { c: Conversation; pins: Conversation[]; order: Conversation[] }) {
    const source = useSource();
    const active = useUi((s) => s.selected === c.id);
    const drag = usePinDrag(c, pins);
    return (
        <RowMenu c={c} order={order}>
            <button
                type="button"
                data-chat={c.id}
                aria-current={active || undefined}
                title={c.name}
                onClick={(e) => !pressed(e) && open(source, c)}
                {...drag}
                className="data-[over]:bg-tint pick-under flex w-1/4 min-w-0 flex-col items-center gap-2 rounded-xl px-1 pt-2.5 pb-2 hover:bg-hover aria-[current]:bg-tint"
            >
                <ConversationFace c={c} size={44} />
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

/** Says why the list is empty, and offers a way on. */
function Nothing() {
    const { all } = useInbox();
    const { view, network, label, filter, set } = useUi();
    const requests = listFor(all, "requests", { network, label }).rest.length;
    // The filter is for chats.
    const name = view === "outbox" ? "" : filterName(filter);
    const [title, text] = name ? ["No chats match", `The filter is on: ${name}.`] : EMPTY[view];
    const way: [string, () => void] | false = name
        ? ["Clear the filter", () => set({ filter: {} })]
        : view === "inbox" &&
          !!network &&
          requests > 0 && [
              `Show ${requests} ${requests === 1 ? "request" : "requests"}`,
              () => set({ view: "requests" }),
          ];
    return (
        <div className="px-6 py-16 text-center">
            <p className="font-medium">{title}</p>
            <p className="mt-1 text-sm text-soft">{text}</p>
            {way && (
                <button type="button" className="side-btn mx-auto mt-3" onClick={way[1]}>
                    {way[0]}
                </button>
            )}
        </div>
    );
}

/** The list of chats, with the pinned ones first. */
export function ChatList() {
    const { pinned, rest } = useList();
    const { status, first } = useSnapshot();
    const { view, network, label, filter, selected, landing, set } = useUi();
    const { list, split } = useLayout();
    const scroller = useRef<HTMLDivElement>(null);
    const pins = useRef<HTMLDivElement>(null);
    const switcher = useRef<HTMLButtonElement>(null);
    const [margin, setMargin] = useState(0);
    const order = [...pinned, ...rest];
    const drafts = filter.what === "drafts";
    const height = drafts ? DRAFT_ROW : ROW;
    const { swipes, handlers } = useChatSwipe(order);
    // eslint-disable-next-line react-hooks/incompatible-library -- this component is not memoised by the compiler
    const rows = useVirtualizer({
        count: rest.length,
        getScrollElement: () => scroller.current,
        estimateSize: () => height,
        overscan: 8,
        scrollMargin: margin,
        getItemKey: (i) => rest[i]?.id ?? i,
    });

    // What is above the rows can grow, as a longer name takes a second line.
    useLayoutEffect(() => {
        const el = pins.current;
        if (!el) return;
        const measure = () => setMargin(el.offsetHeight);
        measure();
        const watch = new ResizeObserver(measure);
        watch.observe(el);
        return () => watch.disconnect();
    }, [view]);
    useLayoutEffect(() => rows.measure(), [height, rows]);
    // Braces matter: newer browsers return a promise here, which React would treat as a clean-up function.
    useEffect(() => {
        scroller.current?.scrollTo(0, 0);
    }, [view, network, label, filter]);
    useEffect(() => {
        const i = rest.findIndex((c) => c.id === selected);
        if (i >= 0) rows.scrollToIndex(i);
        // eslint-disable-next-line react-hooks/exhaustive-deps -- follow the selection, not every reorder
    }, [selected]);

    const focusRow = (id: string) => {
        const i = rest.findIndex((c) => c.id === id);
        if (i >= 0) rows.scrollToIndex(i);
        // A row far away exists only after the scroll.
        requestAnimationFrame(() =>
            scroller.current?.querySelector<HTMLElement>(`[data-chat="${CSS.escape(id)}"]`)?.focus(),
        );
    };
    useEffect(() => {
        if (!landing) return;
        if (landing.id) focusRow(landing.id);
        else requestAnimationFrame(() => switcher.current?.focus());
        // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each chat that leaves, not for each new list
    }, [landing]);

    const move = (e: React.KeyboardEvent) => {
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        const id = (e.target as HTMLElement).closest<HTMLElement>("[data-chat]")?.dataset.chat;
        const next = order[order.findIndex((c) => c.id === id) + (e.key === "ArrowDown" ? 1 : -1)];
        if (!next) return;
        e.preventDefault();
        focusRow(next.id);
    };

    return (
        <section
            aria-label="Chats"
            style={{ "--w": `${list}px` } as React.CSSProperties}
            className="relative flex min-h-0 min-w-0 flex-1 flex-col rounded-l-xl phone:rounded-none bg-panel md:w-(--w) md:flex-none"
        >
            <div className="flex flex-col gap-2 px-3 pt-2 pb-2">
                <div className="flex min-w-0 items-center gap-2">
                    <ViewSwitcher trigger={switcher} />
                    {view !== "outbox" && <FilterMenu />}
                </div>
                <button
                    type="button"
                    onClick={() => set({ dialog: "palette" })}
                    className="flex h-8 touch:h-10 items-center gap-2 rounded-lg border border-line bg-page px-2.5 text-sm text-soft hover:border-edge hover:text-ink"
                >
                    <Search size={14} /> <span className="flex-1 text-left">Find a chat or action</span>{" "}
                    <kbd className="key leading-4 touch:hidden">{MOD === "⌘" ? MOD : "Ctrl "}K</kbd>
                </button>
            </div>
            {view === "outbox" ? (
                <Outbox otherwise={switcher} empty={<Nothing />} />
            ) : (
                /* eslint-disable-next-line jsx-a11y-x/no-static-element-interactions --
                The arrow keys move between the buttons inside. */
                <div
                    ref={scroller}
                    onKeyDown={move}
                    className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2 [scrollbar-width:thin]"
                >
                    <div ref={pins}>
                        {drafts && <DraftsHead order={order} />}
                        {pinned.length > 0 && (
                            <div
                                role="group"
                                aria-label="Pinned"
                                className="mb-1 flex flex-wrap justify-center gap-y-0.5 border-b border-line pb-1.5"
                            >
                                {pinned.map((c) => (
                                    <Pinned key={c.id} c={c} pins={pinned} order={order} />
                                ))}
                            </div>
                        )}
                    </div>
                    {first && (
                        <>
                            {/* Otherwise the empty half beside the list says it. */}
                            {!split && (
                                <div className="px-6 pt-8 pb-6">
                                    <FirstLoad />
                                </div>
                            )}
                            <ComingRows />
                        </>
                    )}
                    {!first && order.length === 0 && <Nothing />}
                    <ul className="relative" {...handlers} style={{ height: rows.getTotalSize() }}>
                        {rows.getVirtualItems().map((v) => {
                            const c = rest[v.index];
                            return (
                                c && (
                                    <li
                                        key={v.key}
                                        aria-setsize={rest.length}
                                        aria-posinset={v.index + 1}
                                        className="absolute inset-x-0 top-0"
                                        style={{ height, transform: `translateY(${v.start - margin}px)` }}
                                    >
                                        {drafts ? (
                                            <>
                                                <RowMenu c={c} order={order}>
                                                    <DraftRow c={c} pressed={pressed} />
                                                </RowMenu>
                                                <DiscardDraft c={c} order={order} />
                                            </>
                                        ) : (
                                            <div className="swipes [--moving:var(--panel)]" data-swipes={c.id}>
                                                {swipes && <SwipeWays c={c} />}
                                                <Row c={c} order={order} />
                                            </div>
                                        )}
                                    </li>
                                )
                            );
                        })}
                    </ul>
                </div>
            )}
            <p className="flex items-center gap-2 border-t border-line px-3.5 py-1.5 text-xs text-soft" role="status">
                <span
                    className={`size-1.5 rounded-full ${status.kind === "live" && !status.trouble ? "bg-[light-dark(#1f7a4d,#6fd3a0)]" : status.kind === "connecting" ? "bg-accent" : "bg-danger"}`}
                />{" "}
                {status.text}
            </p>
            <Divider />
        </section>
    );
}
