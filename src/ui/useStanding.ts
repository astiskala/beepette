/** @file Looks up how a message stands now, and what there is to say about it, for whatever part of the page shows it. */

import { Check, CheckCheck, CircleCheck, Clock, Hourglass, Send, TriangleAlert, type LucideIcon } from "lucide-react";
import { useSyncExternalStore } from "react";
import { blockedReason } from "../domain/route.ts";
import {
    behind,
    explain,
    explainMissing,
    listedIn,
    standingOf,
    type Explained,
    type Standing,
} from "../domain/standing.ts";
import type { Message } from "../domain/types.ts";
import type { Source } from "../source/source.ts";
import { accountName, useInbox, usePage, useSnapshot, useSource } from "./data.ts";

/** The picture for how a message stands. */
export const STANDING_ICONS: Record<Standing, LucideIcon> = {
    waiting: Clock,
    blocked: Hourglass,
    sending: Send,
    held: CircleCheck,
    accepted: CircleCheck,
    sent: Check,
    delivered: CheckCheck,
    failed: TriangleAlert,
    unknown: TriangleAlert,
};

/** The chat's own copy of a message in the outbox. A queued edit shows on the message it changes, if that is loaded. */
export const shownAs = (source: Source, m: Message): Message =>
    source.page(m.chatId).messages.find((x) => m.queuedId !== undefined && x.queuedId === m.queuedId) ?? m;

/** How a message stands, and whether the outbox lists it. Only draws again when one of these changes. */
export function useStanding(m: Message): { standing: Standing | undefined; listed: boolean } {
    const source = useSource();
    const listed = useSyncExternalStore(
        (l) => source.subscribe(l),
        () => listedIn(source.snapshot().outbox ?? [], m)?.stage,
    );
    return {
        standing: standingOf(m, listed && { message: m, accountId: "", stage: listed }),
        listed: listed !== undefined,
    };
}

/** All there is to say about a message, with what its steps need. */
export function useExplained(m: Message): {
    explained: Explained | undefined;
    standing: Standing | undefined;
    /** The account it is fixed to. Empty if that isn't known. */
    accountId: string;
    earlier: Message | undefined;
} {
    const { chats, changes, status, outbox = [] } = useSnapshot();
    const { dir } = useInbox();
    const listed = listedIn(outbox, m);
    const chat = chats.find((c) => c.id === m.chatId);
    const verified = changes === "on" ? true : changes === "unverified" ? false : undefined;
    const accountId = listed?.accountId ?? (chat?.route.state === "clear" ? chat.route.accountId : "");
    const standing = standingOf(m, listed);
    const around = {
        place: dir.accounts.has(accountId) ? accountName(accountId, dir) : "the network",
        connection: { live: status.kind === "live", ended: changes === "ended", text: status.text },
        verified,
        closed: chat ? blockedReason(chat) : "This chat is gone.",
    };
    return {
        // Whatever went wrong with it matters more than that it was deleted.
        explained: standing ? explain(m, standing, around) : explainMissing(m, verified),
        standing,
        accountId,
        earlier: standing === "blocked" ? behind(outbox, m) : undefined,
    };
}

/**
 * The message as its chat has it now, so that a window about it follows what happens to it. Undefined once it isn't
 * there: a queued message gets another id when it is sent.
 */
export const useCurrent = (m: Message): Message | undefined =>
    usePage(m.chatId).messages.find((x) => x.id === m.id || (m.queuedId !== undefined && x.queuedId === m.queuedId));
