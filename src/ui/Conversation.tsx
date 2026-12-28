import { Menu } from "@base-ui/react/menu";
import { ArrowLeft, EllipsisVertical, PanelRight, Search, TriangleAlert, WifiOff, X } from "lucide-react";
import { useState, type DragEvent } from "react";
import type { Conversation as Convo } from "../domain/inbox.ts";
import { bodyText } from "../domain/preview.ts";
import { inShort } from "../domain/text.ts";
import { ConversationFace } from "./bits.tsx";
import { chatActions, DATE_ACTION } from "./chatActions.ts";
import { Composer } from "./Composer.tsx";
import { placeName, placesOf, useInbox, useList, useSnapshot, useSource, useTyping } from "./data.ts";
import { DateDialog } from "./DateDialog.tsx";
import { useLayout } from "./layout.ts";
import { MessageInfo } from "./MessageInfo.tsx";
import { Confirm } from "./Confirm.tsx";
import { ReactDialog } from "./QuickReactions.tsx";
import { RequestBar } from "./RequestBar.tsx";
import { useUi } from "./state.ts";
import { MOD } from "./keys.ts";
import { showTroubleshooting } from "./notice.ts";
import { focusRow, nearest } from "./rowFocus.ts";
import { rowId } from "./useTarget.ts";
import { toggleDetails } from "./threads.ts";
import { Timeline } from "./Timeline.tsx";
import { addFiles } from "./tray.ts";
import { Viewer } from "./Viewer.tsx";
import { MenuPanel } from "./Panel.tsx";

/** Takes files dropped anywhere on the conversation, for its composer. */
function useDrop(c: Convo) {
    const { changes } = useSnapshot();
    const editing = useUi((s) => !!s.edits[c.id]);
    const [over, setOver] = useState(false);
    const holds = (e: DragEvent) => e.dataTransfer.types.includes("Files");
    return {
        over,
        handlers: {
            onDragOver: (e: DragEvent) => {
                if (!holds(e)) return;
                // Without this the browser would leave Beepette and open the file.
                e.preventDefault();
                const ok = changes === "on" && !editing;
                e.dataTransfer.dropEffect = ok ? "copy" : "none";
                setOver(ok);
            },
            onDragLeave: (e: DragEvent) => {
                if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) setOver(false);
            },
            onDrop: (e: DragEvent) => {
                if (!holds(e)) return;
                e.preventDefault();
                setOver(false);
                if (changes === "on" && !editing) void addFiles(c.id, [...e.dataTransfer.files]);
            },
        },
    };
}

/** The menu of the open chat. It adds to what a right click in the list offers, for the keyboard and for touch. */
function ChatMenu({ c }: { c: Convo }) {
    const source = useSource();
    const { pinned, rest } = useList();
    const letterKeys = useUi((s) => s.letterKeys);
    const can = useSnapshot().changes === "on";
    return (
        <Menu.Root>
            <Menu.Trigger className="icon-btn" aria-label="More for this chat" title="More">
                <EllipsisVertical size={18} />
            </Menu.Trigger>
            <MenuPanel align="end" sideOffset={6}>
                {[DATE_ACTION, ...(can ? chatActions(source, c, [...pinned, ...rest]) : [])].map((a) => (
                    <Menu.Item key={a.id} className={`pick menu-item ${a.danger ? "text-danger" : ""}`} onClick={a.run}>
                        <a.icon size={15} className={a.danger ? "" : "text-soft"} />
                        <span className="flex-1">{a.label}</span>
                        {a.key && letterKeys && <kbd className="key touch:hidden">{a.key}</kbd>}
                    </Menu.Item>
                ))}
            </MenuPanel>
        </Menu.Root>
    );
}

/** Opens the search again as it was left, while its result is on screen. */
function BackToResults({ c }: { c: Convo }) {
    const results = useUi((s) => (s.results?.convo === c.id ? s.results : undefined));
    if (!results) return null;
    return (
        <div className="flex shrink-0 items-center gap-1 border-b border-line px-3 py-1 text-sm">
            <button
                type="button"
                className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1 text-left font-medium hover:bg-hover"
                onClick={() => useUi.setState({ dialog: "search", search: results })}
            >
                <ArrowLeft size={15} className="shrink-0" />
                <span className="truncate">
                    {results.query.trim() ? `Back to results for “${results.query}”` : "Back to results"}
                </span>
            </button>
            <button
                type="button"
                className="icon-btn"
                aria-label="Forget these results"
                onClick={() => useUi.setState({ results: undefined })}
            >
                <X size={15} />
            </button>
        </div>
    );
}

/** Asks before a message is deleted for everyone, and says where that reaches. */
function RemoveDialog({ c }: { c: Convo }) {
    const source = useSource();
    const { dir } = useInbox();
    const m = useUi((s) => s.removing);
    const chat = c.chats.find((x) => x.id === m?.chatId);
    if (!m || !chat) return null;
    const close = () => {
        const near = nearest(rowId(m));
        useUi.setState({ removing: undefined });
        // The button that was pressed goes away with the message or with the focus on it.
        requestAnimationFrame(() => {
            if (document.activeElement === document.body) focusRow(near);
        });
    };
    return (
        <Confirm
            label="Delete message"
            title="Delete this message for everyone?"
            action="Delete"
            onClose={close}
            onConfirm={async () => {
                await source.remove(m.chatId, m.id);
                close();
            }}
        >
            <p className="mt-2 line-clamp-3 border-l-2 border-line pl-2.5 text-sm">{bodyText(m.body)}</p>
            <p className="mt-2 text-sm text-soft">
                It is deleted in Beeper, which also asks {placeName(chat, dir)} to delete it. This can't be undone.
                People may have seen it already, and some of their apps may keep it.
            </p>
        </Confirm>
    );
}

/** The dialogs that belong to the open chat. */
function Dialogs({ c }: { c: Convo }) {
    const viewing = useUi((s) => s.viewing);
    const about = useUi((s) => s.about);
    const reacting = useUi((s) => s.reacting);
    const dating = useUi((s) => s.dialog === "date");
    return (
        <>
            <RemoveDialog c={c} />
            {dating && <DateDialog c={c} />}
            {about && <MessageInfo of={about} />}
            {reacting && <ReactDialog m={reacting} />}
            {viewing?.body.kind === "image" && (
                <Viewer m={viewing} media={viewing.body} onClose={() => useUi.setState({ viewing: undefined })} />
            )}
        </>
    );
}

/** What a bad connection means for what the person sends. The list says it too, but a narrow window hides the list. */
function Connection() {
    const { status, changes } = useSnapshot();
    const { split } = useLayout();
    const bad = status.kind === "offline" || !!status.trouble;
    // The composer already says that a session has ended.
    const show = changes !== "ended" && (bad || (status.kind === "connecting" && !split));
    const Icon = status.kind === "offline" ? WifiOff : TriangleAlert;
    const waits = status.kind === "offline" && changes === "on";
    return (
        // Beside the list, the list announces it.
        <div role={split ? undefined : "status"} className="shrink-0 px-4 sm:px-6">
            {show && (
                <p className="mx-auto flex max-w-3xl items-start gap-2 py-1.5 text-xs text-soft">
                    {bad && <Icon size={13} className="mt-px shrink-0 text-danger" />}
                    <span>
                        {status.text}
                        {waits && ". What you send now waits until Beeper can be reached."}
                    </span>
                    {bad && (
                        <button
                            type="button"
                            className="shrink-0 font-medium text-ink underline underline-offset-2 touch:-my-2 touch:min-h-9"
                            onClick={showTroubleshooting}
                        >
                            Troubleshooting
                        </button>
                    )}
                </p>
            )}
        </div>
    );
}

/** Says who is typing. */
function Typing({ c }: { c: Convo }) {
    const names = useTyping(c);
    if (!names.length) return null;
    return (
        // A very short window has no room to spare for it.
        <p className="shrink-0 px-4 sm:px-6 [@media(max-height:449px)]:hidden">
            <span className="mx-auto block max-w-3xl truncate py-1 text-xs text-soft">
                {inShort(names)} {names.length === 1 ? "is" : "are"} typing
            </span>
        </p>
    );
}

/** The open chat, with its header, messages and composer. */
export function Conversation({ c }: { c: Convo }) {
    const { dir } = useInbox();
    const { details, thread, letterKeys, set } = useUi();
    const places = placesOf(c, dir);
    const { over, handlers } = useDrop(c);
    return (
        <main className="relative flex min-w-0 flex-1 flex-col bg-page" aria-label={c.name} {...handlers}>
            {over && (
                <p className="pointer-events-none absolute inset-3 z-40 grid place-items-center rounded-xl border-2 border-dashed border-accent bg-page/90 text-base font-medium">
                    Drop files to attach them
                </p>
            )}
            <header className="relative flex h-14 shrink-0 items-center gap-3.5 border-b border-line px-4 phone:gap-2.5 phone:px-2">
                <button
                    type="button"
                    className="icon-btn md:hidden"
                    aria-label="Back to chats"
                    onClick={() => set({ selected: undefined })}
                >
                    <ArrowLeft size={18} />
                </button>
                <ConversationFace c={c} size={32} />
                <div className="min-w-0 flex-1">
                    <h2 className="truncate text-title leading-tight font-semibold">{c.name}</h2>
                    <p className="truncate text-xs leading-tight text-soft" title={places.full}>
                        {places.short}
                    </p>
                </div>
                <span className="flex shrink-0">
                    <button
                        type="button"
                        className="icon-btn"
                        aria-label="Search this chat"
                        title={`Search this chat (${MOD}+Shift+F)`}
                        onClick={() => set({ dialog: "search", search: { query: "", here: true } })}
                    >
                        <Search size={18} />
                    </button>
                    <button
                        type="button"
                        // On a phone the name opens them, as in other messengers, which leaves more room for it.
                        className="icon-btn phone:absolute phone:inset-y-0 phone:right-24 phone:left-13 phone:h-auto phone:w-auto phone:bg-transparent!"
                        id="details"
                        aria-pressed={details && !thread}
                        aria-label="Details"
                        title={letterKeys ? "Details (D)" : "Details"}
                        onClick={toggleDetails}
                    >
                        <PanelRight size={18} className="phone:hidden" />
                    </button>
                    <ChatMenu c={c} />
                </span>
            </header>
            <BackToResults c={c} />
            <Timeline key={c.id} c={c} />
            <Typing c={c} />
            <Connection />
            <RequestBar c={c} />
            <Composer key={`composer-${c.id}`} c={c} />
            <Dialogs c={c} />
        </main>
    );
}
