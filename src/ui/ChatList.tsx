import { useVirtualizer } from "@tanstack/react-virtual";
import { ListChecks, Search, SquarePen } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Filter } from "../domain/filter.ts";
import { listFor, listsMessages, type Conversation, type View } from "../domain/inbox.ts";
import type { Status } from "../source/source.ts";
import { Activity } from "./Activity.tsx";
import { Spinner, Waiting } from "./bits.tsx";
import { ChatRow, DraftedChat, PinnedChat, RequestedChat } from "./ChatRows.tsx";
import { useInbox, useList, useSnapshot } from "./data.ts";
import { DraftsHead } from "./DraftRows.tsx";
import { Divider } from "./Divider.tsx";
import { MOD } from "./keys.ts";
import { showTroubleshooting } from "./notice.ts";
import { FilterMenu } from "./FilterMenu.tsx";
import { filterName } from "./filters.ts";
import { ComingRows, FirstLoad } from "./FirstLoad.tsx";
import { useLayout } from "./layout.ts";
import { Outbox } from "./Outbox.tsx";
import { PickActions, PickHead } from "./PickBar.tsx";
import { pickTo, startPicking, toggleAll, usePicking } from "./picking.ts";
import { RequestsHead } from "./RequestRows.tsx";
import { type Density, useParts } from "./state.ts";
import { SwipeWays } from "./ChatSwipe.tsx";
import { useChatSwipe } from "./useChatSwipe.ts";
import { ViewSwitcher } from "./ViewSwitcher.tsx";

/** What an empty list says: a title, and what would show there. */
const EMPTY: Record<View, [string, string]> = {
    inbox: ["Inbox is clear", "New messages bring chats back here."],
    low: ["No low priority chats", "Chats you move to low priority show here."],
    snoozed: ["Nothing snoozed", "Chats you snooze in Beeper wait here until their time is up."],
    requests: ["No requests", "People you haven't written with yet show here."],
    archive: ["Nothing archived", "Archived chats show here until something new arrives."],
    outbox: ["Nothing is waiting", "Messages that haven't arrived show here."],
    activity: ["No activity", "Messages that mention you or reply to you show here."],
};
/** What the rows of the list look like. */
type Rows = "chats" | "drafts" | "requests";
/** The height of a row in pixels. A draft also says where it goes, and a request shows more of the message. */
const HEIGHT: Record<Rows, number> = { chats: 60, drafts: 78, requests: 100 };
/** How much each row grows or shrinks with the spacing the person chose. A finger still finds the lowest one. */
const ROOM: Record<Density, number> = { compact: -12, comfortable: 0, spacious: 12 };

/** Says why the list is empty, and offers a way on. */
function Nothing() {
    const { all } = useInbox();
    const { view, network, label, filter, set } = useParts("view", "network", "label", "filter", "set");
    const requests = listFor(all, "requests", { network, label }).rest.length;
    // The filter is for chats.
    const name = listsMessages(view) ? "" : filterName(filter);
    const caughtUp = view === "inbox" && filter.what === "unread" && !filter.who;
    const behind = useSnapshot().status.kind === "connecting";
    const [title, text] = name
        ? [caughtUp ? "You're all caught up" : "No chats match", `The filter is on: ${name}.`]
        : EMPTY[view];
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
            {/* Something may be on its way that belongs here. */}
            {behind && (caughtUp || !name) ? (
                <p className="text-sm text-soft">
                    <Waiting>Checking for new messages</Waiting>
                </p>
            ) : (
                <>
                    <p className="font-medium">{title}</p>
                    <p className="mt-1 text-sm text-soft">{text}</p>
                </>
            )}
            {way && (
                <button type="button" className="side-btn mx-auto mt-3" onClick={way[1]}>
                    {way[0]}
                </button>
            )}
        </div>
    );
}

/** Which rows a view has. The Drafts filter is about the drafts in any view. */
const rowsFor = (view: View, filter: Filter): Rows => {
    if (filter.what === "drafts") return "drafts";
    return view === "requests" ? "requests" : "chats";
};

/** The color of the light beside the connection, once there is one or there can't be. */
const lightOf = ({ kind, trouble }: Status): string => (kind === "live" && !trouble ? "bg-good" : "bg-danger");

/** What the list says above its rows, about drafts and requests. */
function Head({ kind, order, picks }: { kind: Rows; order: Conversation[]; picks: boolean }) {
    if (kind === "drafts" && !picks) return <DraftsHead order={order} />;
    return kind === "requests" && order.length > 0 ? <RequestsHead /> : null;
}

/** Where a row goes, and how high it is. The button in it leaves a line of space below. */
const rowStyle = (height: number, top: number) =>
    ({ height, "--row": `${height - 2}px`, transform: `translateY(${top}px)` }) as React.CSSProperties;

/** The list of chats, with the pinned ones first. */
export function ChatList() {
    const { pinned, rest, order } = useList();
    const { status, first, changes } = useSnapshot();
    const { ids: picked, busy } = usePicking();
    const picks = !!picked || !!busy;
    const { view, network, label, filter, selected, landing, letterKeys, density, set } = useParts(
        "view",
        "network",
        "label",
        "filter",
        "selected",
        "landing",
        "letterKeys",
        "density",
        "set",
    );
    const { list, split } = useLayout();
    const scroller = useRef<HTMLDivElement>(null);
    const pins = useRef<HTMLDivElement>(null);
    const title = useRef<HTMLElement>(null);
    const nameRef = useCallback((el: HTMLElement | null) => {
        title.current = el;
    }, []);
    const [margin, setMargin] = useState(0);
    const kind = rowsFor(view, filter);
    const height = HEIGHT[kind] + ROOM[density];
    const Row = kind === "requests" ? RequestedChat : ChatRow;
    const { swipes, handlers } = useChatSwipe(order);
    const getItemKey = useCallback((i: number) => rest[i]?.id ?? i, [rest]);
    // eslint-disable-next-line react-hooks/incompatible-library -- this component is not memoised by the compiler
    const rows = useVirtualizer({
        count: rest.length,
        getScrollElement: () => scroller.current,
        estimateSize: () => height,
        overscan: 8,
        scrollMargin: margin,
        getItemKey,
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
    // Rows that change in height take the one at the top along.
    const was = useRef(height);
    useLayoutEffect(() => {
        const el = scroller.current;
        const past = (el?.scrollTop ?? 0) - margin;
        rows.measure();
        if (el && past > 0) el.scrollTop = margin + (past * height) / was.current;
        was.current = height;
        // eslint-disable-next-line react-hooks/exhaustive-deps -- a new margin doesn't change the rows
    }, [height, rows]);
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
        const find = () => scroller.current?.querySelector<HTMLElement>(`[data-chat="${CSS.escape(id)}"]`);
        const now = find();
        // A row far away exists only after the scroll.
        if (now) now.focus();
        else requestAnimationFrame(() => find()?.focus());
    };
    useEffect(() => {
        if (!landing) return;
        if (landing.id) focusRow(landing.id);
        else requestAnimationFrame(() => title.current?.focus());
        // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each chat that leaves, not for each new list
    }, [landing]);

    // What the person used to change the picked chats is gone with them.
    const leaving = useRef(-1);
    useEffect(() => {
        if (picks) {
            leaving.current = Math.max(
                0,
                order.findIndex((c) => picked?.has(c.id)),
            );
            return;
        }
        if (document.activeElement !== document.body || leaving.current < 0) return;
        const next = order[Math.min(leaving.current, order.length - 1)];
        leaving.current = -1;
        if (next) focusRow(next.id);
        else title.current?.focus();
        // eslint-disable-next-line react-hooks/exhaustive-deps -- once when picking ends, not for each new list
    }, [picks, picked]);

    const move = (e: React.KeyboardEvent) => {
        if (picked && (MOD === "⌘" ? e.metaKey : e.ctrlKey) && e.key.toLowerCase() === "a") {
            e.preventDefault();
            if (picked.size < order.length) toggleAll(order);
            return;
        }
        if (e.altKey || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
        const id = (e.target as HTMLElement).closest<HTMLElement>("[data-chat]")?.dataset.chat;
        const next = order[order.findIndex((c) => c.id === id) + (e.key === "ArrowDown" ? 1 : -1)];
        if (!next) return;
        e.preventDefault();
        if (e.shiftKey && changes === "on") pickTo(order, next.id, id);
        focusRow(next.id);
    };

    return (
        <section
            aria-label="Chats"
            style={{ "--w": `${list}px` } as React.CSSProperties}
            className="relative flex min-h-0 min-w-0 flex-1 flex-col rounded-l-xl phone:rounded-none bg-panel md:w-(--w) md:flex-none"
        >
            <div className="flex flex-col gap-2 px-3 pt-3 pb-2 touch:pt-2">
                {picks ? (
                    <PickHead order={order} />
                ) : (
                    <>
                        <div className="flex min-w-0 items-center gap-1">
                            <ViewSwitcher name={nameRef} />
                            <button
                                type="button"
                                className="icon-btn"
                                aria-label="New chat"
                                title="New chat"
                                onClick={() => set({ dialog: "new" })}
                            >
                                <SquarePen size={16} />
                            </button>
                            {!listsMessages(view) && <FilterMenu />}
                            {!listsMessages(view) && changes === "on" && order.length > 0 && (
                                <button
                                    type="button"
                                    className="icon-btn"
                                    aria-label="Select chats"
                                    title={letterKeys ? "Select chats (X)" : "Select chats"}
                                    onClick={startPicking}
                                >
                                    <ListChecks size={16} />
                                </button>
                            )}
                        </div>
                        <button
                            type="button"
                            onClick={() => set({ dialog: "palette" })}
                            className="flex h-8 touch:h-10 items-center gap-2 rounded-lg border border-line bg-page px-2.5 text-sm text-soft hover:border-edge hover:text-ink"
                        >
                            <Search size={14} /> <span className="flex-1 text-left">Find a chat or action</span>{" "}
                            <kbd className="key leading-4 touch:hidden">{MOD === "⌘" ? MOD : "Ctrl "}K</kbd>
                        </button>
                    </>
                )}
            </div>
            {view === "outbox" && <Outbox otherwise={title} empty={<Nothing />} />}
            {view === "activity" && <Activity empty={<Nothing />} />}
            {view !== "outbox" && view !== "activity" && (
                /* eslint-disable-next-line jsx-a11y-x/no-static-element-interactions --
                The arrow keys move between the buttons inside. */
                <div
                    ref={scroller}
                    onKeyDown={move}
                    className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2 [scrollbar-width:thin]"
                >
                    <div ref={pins}>
                        <Head kind={kind} order={order} picks={picks} />
                        {pinned.length > 0 && (
                            <div
                                role="group"
                                aria-label="Pinned"
                                className="mb-1 flex flex-wrap justify-center gap-y-0.5 border-b border-line pb-1.5"
                            >
                                {pinned.map((c) => (
                                    <PinnedChat key={c.id} c={c} pins={pinned} order={order} />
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
                                        style={rowStyle(height, v.start - margin)}
                                    >
                                        {kind === "drafts" ? (
                                            <DraftedChat c={c} order={order} />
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
            {picks && <PickActions order={order} />}
            <p className="flex items-center gap-2 border-t border-line px-3.5 py-1.5 text-xs text-soft" role="status">
                {status.kind === "connecting" ? (
                    <Spinner size={12} />
                ) : (
                    <span className={`size-1.5 rounded-full ${lightOf(status)}`} />
                )}{" "}
                <button
                    type="button"
                    title="Troubleshooting"
                    className="min-w-0 rounded text-left hover:underline touch:-my-1.5 touch:min-h-9 touch:flex-1"
                    onClick={showTroubleshooting}
                >
                    {status.text}
                </button>
            </p>
            <Divider />
        </section>
    );
}
