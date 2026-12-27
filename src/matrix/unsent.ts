/** @file Finds the messages that the outbox lists, in the queue and among those that Beeper has already. */

import { isBad } from "../domain/standing.ts";
import type { MatrixClient, MatrixEvent, Room } from "matrix-js-sdk";
import { progressOf, type Outbox } from "../domain/outbox.ts";
import type { Account, Chat, Message } from "../domain/types.ts";
import { byChat, type Unsent } from "../domain/unsent.ts";
import { unlock, type Expiry } from "./latest.ts";
import { deliveryIn, isReportOn, toMessage } from "./messages.ts";
import { OURS, queuedMessage } from "./queue.ts";
import { accountIn } from "./rooms.ts";

/** How long a message may take to leave before it is listed, in milliseconds. Most are gone sooner. */
export const LEAVES_WITHIN = 5000;
/** How long a network may take to confirm a message before it counts as held, in milliseconds. */
export const CONFIRMS_WITHIN = 60_000;
/** How long a message that Beeper has stays listed, in milliseconds. Later its chat still marks it. */
const LISTED_FOR = 7 * 24 * 60 * 60_000;

/** A message that Beeper has, and that went wrong on the way to the network, or that it hasn't confirmed. */
interface Unconfirmed {
    message: Message;
    stage: "held" | "failed" | "unknown";
}

/** Whether a message was sent by this browser. Beeper adds those written in a network's own app without a report. */
const isFromHere = (e: MatrixEvent): boolean =>
    (e.getTxnId() ?? e.getUnsigned().transaction_id)?.startsWith(OURS) === true;

/**
 * The person's recent messages in a chat that Beeper has and the network hasn't taken, with the moments at which that
 * changes by itself. Not every network confirms messages. Silence counts only for one sent from here, in a chat whose
 * network confirmed another. A failure is dealt with once the person has written in the chat again after it.
 */
export function unconfirmedIn(
    room: Room,
    me: string,
    isSettled: (e: MatrixEvent) => boolean,
    now: number,
): { events: MatrixEvent[]; found: Unconfirmed[]; ends: number[] } {
    const events = room.getLiveTimeline().getEvents();
    const own = events.filter(
        (e) => e.getSender() === me && e.getTs() > now - LISTED_FOR && isSettled(e) && !e.isRedacted(),
    );
    // The newest edit stands for its message, as in the chat.
    const sent = own.map((e) => {
        const newest = e.replacingEvent() ?? e;
        return { e, newest, delivery: deliveryIn(room, newest.getId() ?? "").delivery };
    });
    const confirms = sent.some(({ delivery }) => delivery === "sent" || delivery === "delivered");
    const last = own.at(-1);
    const ends: number[] = [];
    const listed: MatrixEvent[] = [];
    const found = sent.flatMap(({ e, newest, delivery }): Unconfirmed[] => {
        const isFailed = isBad(delivery);
        const isSilent = delivery === "accepted" && confirms && isFromHere(newest);
        if (!isFailed && !isSilent && delivery !== "sending") return [];
        if (isFailed) {
            const report = events.findLastIndex((x) => isReportOn(x, newest.getId()));
            if (last && last !== e && events.lastIndexOf(last) > report) return [];
        } else if (newest.getTs() + CONFIRMS_WITHIN > now) {
            ends.push(newest.getTs() + CONFIRMS_WITHIN);
            return [];
        }
        const message = toMessage(room, e, me, true);
        if (message.body.kind === "deleted") return [];
        listed.push(e);
        ends.push(e.getTs() + LISTED_FOR, ...(message.disappears?.at ? [message.disappears.at] : []));
        return [{ message, stage: delivery === "failed" || delivery === "unknown" ? delivery : "held" }];
    });
    return { events: listed, found, ends };
}

/** Puts together what the outbox lists. It only reads: nothing is sent or dropped because of it. */
export class UnsentList {
    private readonly unconfirmed = new Map<string, Unconfirmed[]>();
    /** When each message in the queue was first seen here. Its own time follows the chat's clocks, which can be wrong. */
    private readonly since = new Map<string, number>();

    constructor(
        private readonly outbox: Outbox,
        private readonly expiry: Expiry,
        private readonly isSettled: (e: MatrixEvent) => boolean,
    ) {}

    /** Looks again at what the network said about one chat's messages. */
    read(client: MatrixClient, room: Room): void {
        const { events, found, ends } = unconfirmedIn(room, client.getSafeUserId(), this.isSettled, Date.now());
        unlock(client, events, events.length);
        this.expiry.watch(room.roomId, ends);
        if (found.length) this.unconfirmed.set(room.roomId, found);
        else this.unconfirmed.delete(room.roomId);
    }

    /** Forgets a chat that is gone. What is still queued for it stays listed. */
    forget(chatId: string): void {
        this.unconfirmed.delete(chatId);
    }

    /** Everything to list now, the chat that has waited longest first. Nothing at all if there is none. */
    list(me: string, { chats, accounts }: { chats: Chat[]; accounts: Account[] }): Unsent[] | undefined {
        for (const id of this.since.keys()) if (!this.outbox.has(id)) this.since.delete(id);
        const routes = new Map(this.unconfirmed.size ? chats.map((c) => [c.id, c.route]) : []);
        const items = [...new Set([...this.unconfirmed.keys(), ...this.outbox.chats()])].flatMap((id): Unsent[] => {
            const route = routes.get(id);
            const accountId = route?.state === "clear" ? route.accountId : "";
            return [
                ...(this.unconfirmed.get(id) ?? []).map((u) => ({ ...u, accountId })),
                ...this.queued(id, me, accounts),
            ];
        });
        return items.length ? byChat(items) : undefined;
    }

    /** What waits in one chat's queue, without what only just began to leave. */
    private queued(chatId: string, me: string, accounts: Account[]): Unsent[] {
        const now = Date.now();
        return progressOf(this.outbox.in(chatId)).flatMap(({ item, stage }) => {
            const since = this.since.get(item.id) ?? now;
            this.since.set(item.id, since);
            const isLeaving = this.outbox.isOnline && (stage === "waiting" || stage === "sending");
            if (isLeaving && now - since < LEAVES_WITHIN) {
                this.expiry.watch(chatId, [since + LEAVES_WITHIN]);
                return [];
            }
            return [{ message: queuedMessage(item, me), accountId: accountIn(item, accounts), stage }];
        });
    }
}
