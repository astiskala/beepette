/** @file The messages that the outbox lists: those the person sent that haven't arrived, and why each hasn't. */

import type { Message } from "./types.ts";

/**
 * Why a message hasn't arrived. Each calls for something else, so they are never taken together.
 * - waiting: goes out by itself, once there is a connection
 * - blocked: goes out by itself, once an earlier message of its chat is settled
 * - sending: on its way to Beeper
 * - held: Beeper has it, and the network hasn't confirmed it
 * - failed: certainly not sent, or reported as not sent by the network's bridge
 * - unknown: we cannot tell whether it went out, so the person decides what to do
 */
export type Stage = "waiting" | "blocked" | "sending" | "held" | "failed" | "unknown";

/** A message in the outbox. */
export interface Unsent {
    /** As the chat shows it. Without an id in the queue, Beeper has it already, so it can't be sent again from here. */
    message: Message;
    /** The account it was fixed to when it was sent, even if its chat has moved since. */
    accountId: string;
    stage: Stage;
}

/** Puts the chat that has waited longest first. Within a chat the order stays, because messages leave in it. */
export function byChat(items: Unsent[]): Unsent[] {
    const chats = Map.groupBy(items, (u) => u.message.chatId);
    return [...chats.values()].toSorted((a, b) => (a[0]?.message.at ?? 0) - (b[0]?.message.at ?? 0)).flat();
}
