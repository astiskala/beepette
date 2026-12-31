import { isEqual } from "es-toolkit";
import { CornerUpLeft } from "lucide-react";
import { memo } from "react";
import type { Allowed } from "../domain/allowed.ts";
import { networkIdOf, type Directory } from "../domain/inbox.ts";
import type { Thread } from "../domain/threads.ts";
import type { TimelineRow } from "../domain/timeline.ts";
import type { Chat } from "../domain/types.ts";
import { NetworkBadge } from "./bits.tsx";
import { placeName } from "./data.ts";
import { dayName, exact } from "./format.ts";
import { MessageRow } from "./Message.tsx";
import { Toolbar } from "./MessageActions.tsx";
import { hasItems } from "./messageTools.ts";
import { RowGuard } from "./RowGuard.tsx";
import { rowId } from "./useTarget.ts";

/** A message, and all its row needs. Every part is compared to tell whether the row has to be drawn again. */
interface Props extends TimelineRow {
    convo: string;
    /** Only where the row says something about the chat, because it changes with every message. */
    chat: Chat | undefined;
    dir: Directory;
    remindAt: number | undefined;
    allowed: Allowed;
    merged: boolean;
    group: boolean;
    /** Which of a merged chat's chats it belongs to. */
    place: string | undefined;
    /** The first message that is new. */
    fresh: boolean;
    /** The search result that was opened. */
    found: boolean;
    active: boolean;
    holding: boolean;
    /** Fingers are used, so it may be pulled aside. */
    swipes: boolean;
    /** The thread that it started. */
    thread: Thread | undefined;
    /** It is shown within its thread. */
    inThread: boolean;
    onActive: (id: string) => void;
    onHold: (on: boolean) => void;
}

/** One message with what goes above it. */
function OneRow({
    convo,
    chat,
    dir,
    remindAt,
    allowed,
    merged,
    group,
    place,
    fresh,
    found,
    active,
    holding,
    swipes,
    thread,
    inThread,
    onActive,
    onHold,
    ...row
}: Props) {
    const m = row.message;
    const id = rowId(m);
    const outside = thread || m.thread !== undefined ? "leads to one" : undefined;
    const leads = inThread ? "inside" : outside;
    const tools = [allowed.react, allowed.reply, allowed.edit, hasItems(m, allowed, !!leads)].filter(Boolean).length;
    return (
        <div
            data-msg={id}
            data-found={found || undefined}
            tabIndex={-1}
            role="group"
            aria-label={`${m.senderName}, ${exact(m.at)}${place ? `, ${place}` : ""}`}
            onPointerEnter={() => !holding && onActive(id)}
            // A sent message replaces the queued one, and if that happens under the pointer, entering can go unnoticed.
            onPointerMove={() => !holding && onActive(id)}
            onFocus={() => !holding && onActive(id)}
            className="swipes data-found:rounded-lg data-found:bg-[color-mix(in_srgb,var(--accent)_12%,transparent)]"
        >
            {fresh && (
                <div
                    role="separator"
                    aria-label="New messages"
                    className="mt-4 flex items-center gap-2 text-xs font-medium text-accent"
                >
                    <span className="h-px flex-1 bg-accent/50" /> New messages
                    <span className="h-px flex-1 bg-accent/50" />
                </div>
            )}
            {row.newDay && (
                <h3 className="mt-5 mb-1 text-center text-xs font-medium text-soft">{dayName(row.message.at)}</h3>
            )}
            {merged && chat && (row.networkChanged || row.newDay) && (
                <p className="mt-3 flex items-center gap-2 text-xs text-soft">
                    <span className="h-px flex-1 bg-line" />
                    <NetworkBadge network={dir.networks.get(networkIdOf(chat, dir.accounts) ?? "")} size={16} />{" "}
                    {placeName(chat, dir)}
                    <span className="h-px flex-1 bg-line" />
                </p>
            )}
            {allowed.reply && swipes && (
                <span aria-hidden data-way="right" className="swipe-way left-0">
                    <CornerUpLeft size={20} />
                </span>
            )}
            <RowGuard of={m}>
                <MessageRow
                    row={row}
                    showSender={group}
                    remindAt={remindAt}
                    can={allowed}
                    thread={thread}
                    toolbar={
                        tools > 0 ? (
                            <span
                                className={`message-tools ${m.mine ? "col-start-1 mr-2" : "col-start-3 ml-2"}`}
                                data-tools={tools}
                            >
                                {active && (
                                    <Toolbar
                                        convo={convo}
                                        m={m}
                                        place={place}
                                        can={allowed}
                                        thread={leads}
                                        reactions={chat?.capabilities.reactions}
                                        onHold={onHold}
                                    />
                                )}
                            </span>
                        ) : null
                    }
                />
            </RowGuard>
        </div>
    );
}

/** A long chat has thousands of messages, so only the rows that changed are drawn again. */
export const Row = memo(OneRow, isEqual);
