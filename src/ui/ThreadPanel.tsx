import { X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, type KeyboardEvent } from "react";
import { allowedFor } from "../domain/allowed.ts";
import type { Conversation } from "../domain/inbox.ts";
import { replyCount, threadId, threadOf } from "../domain/threads.ts";
import { layoutTimeline, withoutDeleted, type TimelineRow } from "../domain/timeline.ts";
import type { Chat, Message } from "../domain/types.ts";
import type { MessagePage } from "../source/source.ts";
import { Label } from "./bits.tsx";
import { Composer } from "./Composer.tsx";
import { placeName, useInbox, usePage, useSource } from "./data.ts";
import { useLayout } from "./layout.ts";
import { Modal } from "./Modal.tsx";
import { moveFocus } from "./rowFocus.ts";
import { DropHint } from "./Panel.tsx";
import { Rows } from "./Rows.tsx";
import { useOnSent } from "./sending.ts";
import { useUi, type OpenThread } from "./state.ts";
import { closeThread } from "./threads.ts";
import { useAllowed } from "./useAllowed.ts";
import { useDrop } from "./useDrop.ts";

/** Which thread to show, and of which conversation. */
interface Props {
    c: Conversation;
    thread: OpenThread;
}

/** A thread: beside the chat, or on top of it where there is no room. */
export function ThreadPanel(props: Props) {
    const { beside, thread } = useLayout();
    if (beside) {
        return (
            <aside
                aria-label="Thread"
                style={{ width: thread }}
                className="flex shrink-0 flex-col border-l border-line bg-page"
            >
                <Content {...props} />
            </aside>
        );
    }
    return (
        <Modal
            label="Thread"
            onClose={closeThread}
            className="mr-0! h-dvh max-h-none! w-full max-w-none! rounded-none! border-y-0! border-r-0! sm:w-100 phone:border-0! phone:py-[env(safe-area-inset-top)] phone:sm:w-full"
        >
            <div className="flex h-full flex-col">
                <Content {...props} />
            </div>
        </Modal>
    );
}

/** Says that a part of the thread is missing, and loads more of the chat if there is more. */
function Missing({ chatId, page }: { chatId: string; page: MessagePage }) {
    const source = useSource();
    const offer = page.failed ? "Couldn't load older messages. Try again" : "Show older messages";
    return (
        <div role="status" className="mt-3 rounded-lg border border-line px-3 py-2 text-sm text-soft">
            <p>
                {page.hasOlder
                    ? "The first message of this thread isn't loaded, so earlier replies may be missing."
                    : "Beeper doesn't have the first message of this thread, so earlier replies may be missing."}
            </p>
            {page.hasOlder && (
                <button
                    type="button"
                    disabled={page.loading}
                    className="side-btn mt-2"
                    onClick={() => void source.loadOlder(chatId)}
                >
                    <Label busy={page.loading} now="Loading older messages">
                        {offer}
                    </Label>
                </button>
            )}
        </div>
    );
}

/** Where a reply to the thread is written, or why its network takes none. */
function Reply({ c, chat, first, replies }: { c: Conversation; chat: Chat; first: Message; replies: Message[] }) {
    const { dir } = useInbox();
    const last = replies.findLast((m) => m.queuedId === undefined && m.body.kind !== "deleted")?.id ?? first.id;
    const thread = useMemo(() => ({ first, last }), [first, last]);
    // Whether this browser may send at all is for the composer to say.
    if (allowedFor(first, chat, true, 0).thread) return <Composer c={c} thread={thread} />;
    const why =
        first.body.kind === "deleted"
            ? "The first message was deleted, so this thread takes no more replies."
            : !chat.capabilities.thread && `${placeName(chat, dir)} doesn't take replies in threads.`;
    return why && <p className="border-t border-line px-4 py-2.5 text-center text-sm text-soft">{why}</p>;
}

/** The replies that the person wants to see. Those that answer the first message needn't quote it here. */
const tidy = (replies: Message[], root: string, showDeleted: boolean): Message[] =>
    (showDeleted ? replies : withoutDeleted(replies, () => false)).map(({ replyTo, ...m }) =>
        replyTo && replyTo.id !== root ? { ...m, replyTo } : m,
    );

/** Keeps the end of a thread in view while the person is there or writes, and starts at the message it was opened from. */
function usePlace(c: Conversation, root: string, from: string, rows: TimelineRow[]) {
    const look = useUi((s) => `${s.textSize} ${s.density}`);
    const box = useRef<HTMLDivElement>(null);
    const atEnd = useRef(false);
    const note = useCallback(() => {
        const el = box.current;
        if (el) atEnd.current = el.scrollHeight - el.clientHeight - el.scrollTop < 40;
    }, []);
    useEffect(() => {
        const row = box.current?.querySelector<HTMLElement>(`[data-msg="${CSS.escape(from)}"]`);
        row?.scrollIntoView({ block: "center" });
        (row ?? box.current)?.focus({ preventScroll: true });
        note();
    }, [from, note]);
    useOnSent(
        c.id,
        useCallback(
            (thread) => {
                if (thread === root) atEnd.current = true;
            },
            [root],
        ),
    );
    useLayoutEffect(() => {
        if (atEnd.current) box.current?.scrollTo(0, box.current.scrollHeight);
    }, [rows, look]);
    return { box, note };
}

/** The first message, its replies, and a composer that says which network they go to. */
function Content({ c, thread: { chatId, root, from } }: Props) {
    const { dir } = useInbox();
    const page = usePage(chatId);
    const showDeleted = useUi((s) => s.showDeleted);
    const { first, replies } = useMemo(() => threadOf(page.messages, root), [page.messages, root]);
    const rows = useMemo(() => {
        const shown = tidy(replies, root, showDeleted);
        return layoutTimeline(first ? [first, ...shown] : shown);
    }, [first, replies, root, showDeleted]);
    const { box, note } = usePlace(c, root, `${chatId}/${from}`, rows);
    const allowed = useAllowed(c);
    const chat = c.chats.find((x) => x.id === chatId);
    const count = replies.filter((m) => m.body.kind !== "deleted").length;
    const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
        // A menu that was opened from here isn't inside, and closes by itself.
        if (!(e.target instanceof Node) || !e.currentTarget.contains(e.target) || e.nativeEvent.isComposing) return;
        if (e.key === "Escape") closeThread();
        else if (e.altKey || !box.current || !moveFocus(box.current, e.target, e.key)) return;
        e.preventDefault();
    };
    const { over, handlers } = useDrop(
        first && chat && allowedFor(first, chat, true, 0).thread ? threadId(chatId, root) : undefined,
    );
    return (
        // The keys reach the messages and the buttons here, whichever has the focus.
        <div role="presentation" className="relative flex min-h-0 flex-1 flex-col" onKeyDown={onKeyDown} {...handlers}>
            {over && <DropHint />}
            <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line px-4">
                <div className="min-w-0 flex-1">
                    <h2 className="truncate text-title leading-tight font-semibold">Thread</h2>
                    <p className="truncate text-xs leading-tight text-soft">
                        {first ? replyCount(count) : `${replyCount(count)} loaded`}
                        {chat && `, ${c.name} on ${placeName(chat, dir)}`}
                    </p>
                </div>
                <button type="button" data-first className="icon-btn" aria-label="Close thread" onClick={closeThread}>
                    <X size={18} />
                </button>
            </header>
            <div
                ref={box}
                onScroll={note}
                tabIndex={0}
                role="log"
                aria-live="off"
                aria-label="Messages in this thread"
                className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 [scrollbar-width:thin]"
            >
                <Rows c={c} rows={rows} can={(m) => ({ ...allowed(m), reply: false, edit: false, thread: false })}>
                    {!first && <Missing chatId={chatId} page={page} />}
                </Rows>
                {!!first && !rows[1] && <p className="mt-4 text-sm text-soft">No replies.</p>}
            </div>
            {first && chat && <Reply c={c} chat={chat} first={first} replies={replies} />}
        </div>
    );
}
