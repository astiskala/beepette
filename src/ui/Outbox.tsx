import { useLayoutEffect, useRef, type FocusEvent, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { bodyText } from "../domain/preview.ts";
import { isBad, labelOf } from "../domain/standing.ts";
import type { Source } from "../source/source.ts";
import { arrowStep } from "./arrows.ts";
import { openAt } from "./actions.ts";
import { ConversationFace, Face, NetworkBadge } from "./bits.tsx";
import { accountName, useInbox, useOutbox, useSource, type OutboxRow } from "./data.ts";
import { exact, listTime } from "./format.ts";
import { useUi } from "./state.ts";
import { UnsentButtons } from "./UnsentButtons.tsx";
import { STANDING_ICONS, shownAs, useExplained } from "./useStanding.ts";
import { rowId, useCurrentMessage } from "./useTarget.ts";

/** Opens the chat where the message is. */
function goTo(source: Source, { message: m, c }: OutboxRow): void {
    if (!c) return;
    openAt(c, { chatId: m.chatId, id: shownAs(source, m).id });
}

/** One message, with its chat, where it was to go, and why it isn't there. */
function OutboxItem({ row }: { row: OutboxRow }) {
    const source = useSource();
    const { dir } = useInbox();
    const { message: m, accountId, stage, c } = row;
    const active = useCurrentMessage(c, m.chatId, () => shownAs(source, m).id);
    const { explained } = useExplained(m);
    const Icon = STANDING_ICONS[stage];
    const name = c?.name ?? "A chat that is gone";
    const place = accountName(accountId, dir);
    const words = bodyText(m.body);
    const network = dir.networks.get(dir.accounts.get(accountId)?.networkId ?? "");
    return (
        <li className="border-b border-line py-1 last:border-b-0">
            <button
                type="button"
                data-unsent={rowId(m)}
                aria-current={active || undefined}
                aria-disabled={!c || undefined}
                onClick={() => goTo(source, row)}
                className="pick flex w-full items-start gap-3.5 rounded-lg px-2.5 py-2 text-left not-aria-disabled:hover:bg-hover aria-[current]:bg-tint touch:active:bg-hover"
            >
                {c ? <ConversationFace c={c} size={38} /> : <Face name="?" size={38} />}
                <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-2">
                        <span title={name} className="truncate font-medium">
                            {name}
                        </span>
                        <time
                            dateTime={new Date(m.at).toISOString()}
                            title={exact(m.at)}
                            className="ml-auto shrink-0 text-xs text-soft tabular-nums"
                        >
                            {listTime(m.at)}
                        </time>
                    </span>
                    <span className="flex items-center gap-1.5 text-xs text-soft">
                        <NetworkBadge network={network} size={14} />
                        <span title={place} className="truncate">
                            {place}
                        </span>
                    </span>
                    <span className="mt-1 line-clamp-2 text-sm wrap-anywhere">{words}</span>
                    <span
                        className={`mt-1 flex items-center gap-1 text-xs font-medium ${isBad(stage) ? "text-danger" : "text-ink"}`}
                    >
                        <Icon size={13} className="shrink-0" /> {labelOf(m, stage)}
                    </span>
                    <span className="block text-xs wrap-anywhere text-soft">{explained?.says}</span>
                </span>
            </button>
            {m.queuedId !== undefined && explained?.steps.includes("drop") && (
                // Lines the first button up with the words.
                <span className="flex pb-1 pl-12.5 touch:pl-11.5">
                    <UnsentButtons m={m} id={m.queuedId} about={words.slice(0, 60)} />
                </span>
            )}
        </li>
    );
}

/**
 * Keeps the focus in the list when a message in it is settled. The browser drops it when what had it goes away, and it
 * then moves to the message that took its place.
 */
function useFocus(rows: OutboxRow[], box: RefObject<HTMLElement | null>, otherwise: RefObject<HTMLElement | null>) {
    const last = useRef<{ id: string; index: number } | undefined>(undefined);
    const buttons = () => [...(box.current?.querySelectorAll<HTMLElement>("[data-unsent]") ?? [])];
    useLayoutEffect(() => {
        if (!last.current || document.activeElement !== document.body) return;
        const { id, index } = last.current;
        const all = buttons();
        const next = all.find((b) => b.dataset.unsent === id) ?? all[Math.min(index, all.length - 1)];
        if (!next) last.current = undefined;
        (next ?? otherwise.current)?.focus();
        // eslint-disable-next-line react-hooks/exhaustive-deps -- only a change to the messages can take the focus away
    }, [rows]);
    return {
        onFocus: (e: FocusEvent) => {
            const own = e.target.closest("li")?.querySelector<HTMLElement>("[data-unsent]");
            if (own?.dataset.unsent) last.current = { id: own.dataset.unsent, index: buttons().indexOf(own) };
        },
        // Only the person moving away ends up here, not a button that is taken off the page.
        onBlur: () => (last.current = undefined),
        onKeyDown: (e: KeyboardEvent) => {
            const step = arrowStep(e.key);
            const next = step && last.current && buttons()[last.current.index + step];
            if (!next) return;
            e.preventDefault();
            next.focus();
        },
    };
}

/**
 * The messages that haven't arrived, in place of the chats. Once none are left it shows `empty`, and the focus goes to
 * `otherwise`.
 */
export function Outbox({ otherwise, empty }: { otherwise: RefObject<HTMLElement | null>; empty: ReactNode }) {
    const { labels } = useInbox();
    const network = useUi((s) => s.network);
    const label = useUi((s) => labels.find((l) => l.id === s.label)?.id);
    const rows = useOutbox({ network, label });
    const box = useRef<HTMLUListElement>(null);
    const handlers = useFocus(rows, box, otherwise);
    return (
        <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2 [scrollbar-width:thin]">
            {!rows.length && empty}
            <ul ref={box} aria-label="Messages that haven't arrived" hidden={!rows.length} {...handlers}>
                {rows.map((row) => (
                    <OutboxItem key={rowId(row.message)} row={row} />
                ))}
            </ul>
        </div>
    );
}
