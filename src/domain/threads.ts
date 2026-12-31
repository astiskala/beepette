/** @file Finds the threads among the messages that are loaded, and what belongs to each. */

import type { Conversation } from "./inbox.ts";
import type { Message } from "./types.ts";

/** How many faces stand beside the number of replies. */
const FACES = 3;

/** What to say about a thread under the message it started with. */
export interface Thread {
    /** How many replies it has, going by what is loaded. */
    count: number;
    /** Who wrote in it, the latest first. */
    people: { id: string; name: string; picture?: string }[];
}

/** Whether a message is a reply in a thread that still says something. */
const isReplyIn = (m: Message) => m.thread !== undefined && m.body.kind !== "deleted";

/** Names a thread by the chat it is in and the message it started with. */
export const threadId = (chatId: string, root: string): string => `${chatId}/${root}`;

/** The chat and the first message in a thread's name. Undefined for the id of a chat. */
export function partsOf(id: string): { chatId: string; root: string } | undefined {
    const at = id.indexOf("/");
    return at < 0 ? undefined : { chatId: id.slice(0, at), root: id.slice(at + 1) };
}

/** Whether what is written under this name belongs to a conversation: in its chat, or in one of its threads. */
export const isOf = (c: Conversation, id: string): boolean =>
    id === c.id || c.chats.some((x) => id.startsWith(threadId(x.id, "")));

/** The threads that these messages belong to, by `threadId`. */
export function threadsIn(messages: Message[]): Map<string, Thread> {
    const found = new Map<string, Thread>();
    for (const m of messages.toReversed()) {
        if (m.thread === undefined || !isReplyIn(m)) continue;
        const id = threadId(m.chatId, m.thread);
        const thread = found.get(id) ?? { count: 0, people: [] };
        thread.count++;
        if (thread.people.length < FACES && !thread.people.some((p) => p.id === m.senderId)) {
            thread.people.push({
                id: m.senderId,
                name: m.senderName,
                ...(m.senderPicture ? { picture: m.senderPicture } : {}),
            });
        }
        found.set(id, thread);
    }
    return found;
}

/** The message that a thread started with, if it is loaded, and the replies after it. */
export function threadOf(messages: Message[], root: string): { first: Message | undefined; replies: Message[] } {
    return { first: messages.find((m) => m.id === root), replies: messages.filter((m) => m.thread === root) };
}

/** "1 reply" or "4 replies". */
export const replyCount = (n: number): string => `${n} ${n === 1 ? "reply" : "replies"}`;
