import {
    CircleX,
    HeartPulse,
    Keyboard,
    ListChecks,
    ListFilter,
    MessagesSquare,
    Monitor,
    Moon,
    Search,
    Settings as Cog,
    SquarePen,
    Sun,
    X,
    type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { listsMessages, searchConversations } from "../domain/inbox.ts";
import { open } from "./actions.ts";
import { ConversationFace } from "./bits.tsx";
import { chatActions, DATE_ACTION } from "./chatActions.ts";
import { placesOf, useInbox, useList, useSnapshot, useSource } from "./data.ts";
import { MOD } from "./keys.ts";
import { showTroubleshooting, undoLast } from "./notice.ts";
import { useLayout } from "./layout.ts";
import { ForwardDialog } from "./ForwardDialog.tsx";
import { GroupDialogs } from "./GroupDialogs.tsx";
import { Help } from "./Help.tsx";
import { VerifyDialog } from "./VerifyDialog.tsx";
import { MergeDialog } from "./MergeDialog.tsx";
import { Modal } from "./Modal.tsx";
import { SearchMessages } from "./SearchMessages.tsx";
import { NewChat } from "./NewChat.tsx";
import { Settings } from "./Settings.tsx";
import { FILTERS } from "./filters.ts";
import { useViews } from "./useViews.ts";
import { useUi } from "./state.ts";
import { startPicking, usePicking } from "./picking.ts";

/** Closes the open dialog. */
const close = () => useUi.getState().set({ dialog: undefined, settingsAt: undefined });

/** A line in the palette, and what choosing it does. */
interface Item {
    id: string;
    label: string;
    icon: ReactNode;
    /** What tells it apart, such as where a chat is. */
    hint?: string;
    /** The keys that do the same. */
    keys?: string[];
    run: () => void;
}

/** An icon in the palette, as wide as the pictures of the chats. */
const icon = (Icon: LucideIcon) => <Icon size={18} className="mx-1 shrink-0 text-soft" />;

const THEMES = [
    ["light", "light", Sun],
    ["dark", "dark", Moon],
    ["system", "the device's", Monitor],
] as const;

/** The palette to find a chat or an action by typing. */
function Palette() {
    const source = useSource();
    const { changes } = useSnapshot();
    const { all, byId, dir, labels } = useInbox();
    const { pinned, rest } = useList();
    const { selected, letterKeys, set, network, label, view } = useUi();
    const input = useRef<HTMLInputElement>(null);
    const labelId = labels.find((l) => l.id === label)?.id;
    const views = useViews({ network, label: labelId });
    const [query, setQuery] = useState("");
    const [index, setIndex] = useState(0);
    const list = useRef<HTMLDivElement>(null);
    const current = selected ? byId.get(selected) : undefined;

    const searchAll = useCallback(
        () => set({ dialog: "search", search: { query: query.trim(), here: false } }),
        [set, query],
    );

    const items = useMemo<Item[]>(() => {
        const chats = searchConversations(all, query, 30).map((c): Item => ({
            id: c.id,
            label: c.name,
            icon: <ConversationFace c={c} size={26} />,
            hint: [c.archived ? "Archived" : c.aside === "request" ? "Message request" : "", placesOf(c, dir).short]
                .filter(Boolean)
                .join(", "),
            run: () => open(source, c),
        }));
        const letter = (key?: string) => (key && letterKeys ? [key] : []);
        const actions: Item[] = [
            ...(current
                ? [DATE_ACTION, ...(changes === "on" ? chatActions(source, current, [...pinned, ...rest]) : [])].map(
                      (a) => ({
                          id: `a-${a.id}`,
                          icon: icon(a.icon),
                          label: `${a.label}: ${current.name}`,
                          keys: letter(a.key),
                          run: a.run,
                      }),
                  )
                : []),
            ...views.map(({ id: v, label: name, icon: Icon, key }) => ({
                icon: icon(Icon),
                id: `v-${v}`,
                label: `Go to ${name.toLowerCase()}`,
                keys: letter(key),
                run: () => set({ view: v }),
            })),
            ...FILTERS.map(({ label: name, filter, key }) => ({
                icon: icon(ListFilter),
                id: `f-${name}`,
                label: name,
                keys: letter(key),
                // A list of messages has no filter.
                run: () => set({ filter, ...(listsMessages(view) && { view: "inbox" as const }) }),
            })),
            ...THEMES.map(([t, name, Icon]) => ({
                id: `t-${t}`,
                icon: icon(Icon),
                label: `Use ${name} theme`,
                run: () => set({ theme: t }),
            })),
            ...(changes === "on" && !listsMessages(view)
                ? [
                      {
                          id: "select",
                          icon: icon(ListChecks),
                          label: "Select chats",
                          keys: letter("X"),
                          run: startPicking,
                      },
                  ]
                : []),
            { id: "new", icon: icon(SquarePen), label: "New chat", run: () => set({ dialog: "new" }) },
            {
                id: "settings",
                icon: icon(Cog),
                label: "Settings",
                keys: [MOD, ","],
                run: () => set({ dialog: "settings" }),
            },
            { id: "troubleshooting", icon: icon(HeartPulse), label: "Troubleshooting", run: showTroubleshooting },
            {
                id: "help",
                icon: icon(Keyboard),
                label: "Show shortcuts",
                keys: letter("?"),
                run: () => set({ dialog: "help" }),
            },
        ];
        const words = query.trim();
        const search: Item = {
            id: "search",
            icon: icon(MessagesSquare),
            label: words ? `Search messages for “${words}”` : "Search messages",
            keys: letterKeys ? ["/"] : [],
            run: searchAll,
        };
        const q = words.toLocaleLowerCase();
        const matching = actions.filter((a) => a.label.toLocaleLowerCase().includes(q));
        return q ? [...chats, ...matching, search] : [...chats.slice(0, 8), search, ...matching];
    }, [all, query, source, changes, current, pinned, rest, set, dir, views, letterKeys, searchAll, view]);

    const active = Math.min(index, items.length - 1);
    useEffect(() => {
        list.current?.children[active]?.scrollIntoView({ block: "nearest" });
    }, [active, query]);
    const run = (i: Item | undefined) => {
        if (!i) return;
        set({ dialog: undefined });
        i.run();
    };

    return (
        <Modal label="Find a chat or action" onClose={close} className="mt-[12vh] w-[min(36rem,calc(100vw-2rem))]">
            <div className="search-bar">
                <Search size={17} className="shrink-0 text-soft max-[480px]:hidden" />
                <input
                    ref={input}
                    autoFocus
                    role="combobox"
                    aria-expanded
                    aria-controls="palette-list"
                    aria-activedescendant={items[active] ? `p-${active}` : undefined}
                    aria-label="Find a chat or action"
                    value={query}
                    placeholder="Find a chat or action"
                    className="min-w-0 flex-1 bg-transparent py-3 text-[15px] outline-none placeholder:text-soft"
                    onChange={(e) => {
                        setQuery(e.target.value);
                        setIndex(0);
                    }}
                    onKeyDown={(e) => {
                        if (e.nativeEvent.isComposing) return;
                        const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
                        if (step && items.length) {
                            e.preventDefault();
                            setIndex((active + step + items.length) % items.length);
                        } else if (e.key === "Enter") {
                            e.preventDefault();
                            run(items[active]);
                        }
                    }}
                />
                {query && (
                    <button
                        type="button"
                        className="icon-btn"
                        aria-label="Clear search"
                        title="Clear search"
                        onClick={() => {
                            setQuery("");
                            setIndex(0);
                            input.current?.focus();
                        }}
                    >
                        <CircleX size={16} />
                    </button>
                )}
                <button
                    type="button"
                    aria-label="Search messages"
                    title="Search messages"
                    className="flex h-8 touch:h-10 shrink-0 items-center gap-1.5 rounded-md px-2 text-sm font-medium text-accent hover:bg-tint"
                    onClick={searchAll}
                >
                    <MessagesSquare size={16} />
                    <span className="hidden min-[480px]:inline">Search messages</span>
                </button>
                <button
                    type="button"
                    className="icon-btn"
                    aria-label="Close search"
                    title="Close search (Esc)"
                    onClick={close}
                >
                    <X size={17} />
                </button>
            </div>
            <div
                ref={list}
                id="palette-list"
                role="listbox"
                aria-label="Results"
                className="max-h-[50vh] overflow-y-auto p-1.5"
            >
                {items.map((i, n) => (
                    /* eslint-disable-next-line jsx-a11y-x/click-events-have-key-events, jsx-a11y-x/interactive-supports-focus --
                       Focus stays in the text box, which names the active option. */
                    <div
                        key={i.id}
                        id={`p-${n}`}
                        role="option"
                        aria-selected={n === active}
                        onMouseMove={() => setIndex(n)}
                        onClick={() => run(i)}
                        className="pick flex min-h-9 touch:min-h-11 items-center gap-3.5 rounded-lg px-2.5 py-1.5 aria-selected:bg-tint"
                    >
                        {i.icon}
                        <span title={i.label} className="min-w-0 flex-1 truncate">
                            {i.label}
                        </span>
                        {i.hint && (
                            <span title={i.hint} className="max-w-[45%] truncate text-xs text-soft">
                                {i.hint}
                            </span>
                        )}
                        {!!i.keys?.length && (
                            <span className="flex shrink-0 gap-1 touch:hidden">
                                {i.keys.map((k) => (
                                    <kbd key={k} className="key">
                                        {k}
                                    </kbd>
                                ))}
                            </span>
                        )}
                    </div>
                ))}
            </div>
        </Modal>
    );
}

/** A short message at the bottom, often with a way to undo. It stays while someone points at it. */
function Toast() {
    const { toast, selected, letterKeys, set } = useUi();
    const { list } = useLayout();
    const picks = usePicking((s) => !!s.ids || !!s.busy);
    const [held, setHeld] = useState(false);
    // What failed stays until the person has dealt with it.
    const stays = !!toast?.again;
    const dismiss = () => {
        setHeld(false);
        set({ toast: undefined });
    };
    useEffect(() => {
        if (!toast || stays || held) return;
        const t = setTimeout(() => set({ toast: undefined }), 8000);
        return () => clearTimeout(t);
    }, [toast, stays, held, set]);
    const act = toast?.undo ?? toast?.again;
    return (
        // Beside the chat rather than on it, where it would look like a part of the messages.
        <div
            role="status"
            style={{ "--w": `${list}px` } as CSSProperties}
            className={`pointer-events-none fixed inset-x-0 z-40 flex justify-center px-2 md:top-auto md:right-auto md:left-14 md:w-(--w) ${picks ? "md:bottom-32" : "md:bottom-9"} ${selected ? "top-16" : picks ? "bottom-32 phone:bottom-52" : "bottom-9 phone:bottom-24"}`}
        >
            {toast && (
                /* eslint-disable-next-line jsx-a11y-x/no-static-element-interactions --
                   Only the time it stays depends on these. Its buttons do the work. */
                <div
                    className="pointer-events-auto flex max-w-xl items-center md:w-full gap-3 rounded-lg bg-ink py-1.5 pr-1.5 pl-3.5 text-sm text-page shadow-lg"
                    onPointerEnter={() => setHeld(true)}
                    onPointerLeave={() => setHeld(false)}
                    onFocus={() => setHeld(true)}
                    onBlur={() => setHeld(false)}
                >
                    <span className="min-w-0 flex-1 wrap-anywhere">{toast.text}</span>
                    {act && (
                        <button
                            type="button"
                            className="shrink-0 rounded-md px-2 py-1 font-semibold underline underline-offset-2"
                            title={toast.undo && letterKeys ? "Undo (Z)" : undefined}
                            onClick={() => {
                                setHeld(false);
                                if (undoLast()) return;
                                dismiss();
                                act();
                            }}
                        >
                            {toast.undo ? "Undo" : "Try again"}
                        </button>
                    )}
                    {stays && (
                        <button
                            type="button"
                            aria-label="Dismiss"
                            className="grid size-7 touch:size-9 shrink-0 place-items-center rounded-md"
                            onClick={dismiss}
                        >
                            <X size={15} />
                        </button>
                    )}
                </div>
            )}
        </div>
    );
}

/** Whatever lies on top of the page: the palette, the settings, the shortcuts and short messages. */
export function Overlays() {
    const dialog = useUi((s) => s.dialog);
    return (
        <>
            {dialog === "new" && <NewChat onClose={close} />}
            {dialog === "palette" && <Palette />}
            {dialog === "help" && <Help onClose={close} />}
            {dialog === "search" && <SearchMessages onClose={close} />}
            {dialog === "settings" && <Settings onClose={close} />}
            {dialog === "verify" && <VerifyDialog onClose={close} />}
            <MergeDialog />
            <ForwardDialog />
            <GroupDialogs />
            <Toast />
        </>
    );
}
