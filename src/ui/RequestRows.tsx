/** @file The chats in the Requests list, which say enough about each request to judge it without opening it. */

import type { ButtonHTMLAttributes, ReactNode } from "react";
import { isUnread, type Conversation } from "../domain/inbox.ts";
import { ConversationFace } from "./bits.tsx";
import { placeName, useInbox, useSnapshot } from "./data.ts";
import { exact, listTime } from "./format.ts";
import { requestIn } from "./requests.ts";
import { useUi } from "./state.ts";

/** One request: who wrote, through which network and account, and the start of what they wrote. The rest is what a press does. */
export function RequestRow({
    c,
    tick,
    count,
    ...press
}: ButtonHTMLAttributes<HTMLButtonElement> & {
    c: Conversation;
    /** Shows whether it is picked, while chats are. */
    tick: ReactNode;
    /** How much is unread. */
    count: ReactNode;
}) {
    const { dir } = useInbox();
    const active = useUi((s) => s.selected === c.id);
    const chat = requestIn(c) ?? c.chats[0];
    const place = placeName(chat, dir);
    const weight = isUnread(c) ? "font-semibold" : "font-medium";
    return (
        <button
            {...press}
            type="button"
            data-chat={c.id}
            aria-current={active || undefined}
            className="swipe-moves flex h-24.5 w-full items-center gap-3.5 pick rounded-lg touch:active:bg-hover px-2.5 text-left hover:bg-hover aria-[current]:bg-tint"
        >
            {tick}
            <ConversationFace c={c} size={38} />
            <span className="min-w-0 flex-1">
                <span className="flex items-baseline gap-2">
                    <span title={c.name} className={`truncate ${weight}`}>
                        {c.name}
                    </span>
                    <time
                        dateTime={new Date(c.lastActivity).toISOString()}
                        title={exact(c.lastActivity)}
                        className="ml-auto shrink-0 text-xs text-soft tabular-nums"
                    >
                        {listTime(c.lastActivity)}
                    </time>
                </span>
                <span title={place} className="block truncate text-xs text-soft">
                    {chat.group ? `Group on ${place}` : place}
                </span>
                <span className="mt-0.5 flex items-start gap-2">
                    <span className="line-clamp-2 flex-1 text-sm wrap-anywhere">{c.preview}</span>
                    {count}
                </span>
            </span>
        </button>
    );
}

/** Says what opening a request does, before the person opens one. */
export function RequestsHead() {
    const reads = useSnapshot().changes === "on";
    return (
        <p className="mb-1 border-b border-line px-2.5 pb-2 text-sm text-soft">
            Opening a request doesn&apos;t accept it.
            {reads && " It does mark it as read, and the sender may see that."}
        </p>
    );
}
