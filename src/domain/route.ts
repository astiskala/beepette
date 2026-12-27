/**
 * @file Decides which chat and account a message goes to. A wrong answer sends it to the wrong place, so anything
 * uncertain is left to the person. The rules are under "Message integrity" in docs/architecture.md.
 */

import type { Conversation } from "./inbox.ts";
import type { Chat } from "./types.ts";

/** What settled where a message goes. */
type Because = "only chat" | "reply" | "your choice" | "latest" | "default";

/** The one chat that a message will go to and why it was chosen, or the reason that nothing can be sent. */
export type SendRoute =
    | { ok: true; chatId: string; accountId: string; because: Because }
    | { ok: false; reason: string; canChoose: boolean };

/** Why a chat can't be sent to. Undefined if it can. */
export function blockedReason(chat: Chat): string | undefined {
    if (chat.route.state === "clear") return undefined;
    if (chat.route.state === "conflict") {
        const { names } = chat.route;
        const where = names.length > 1 ? `network (${names.join(", ")})` : `of your accounts on ${names.join("")}`;
        return `This chat is recorded on more than one ${where}. Sending is off because it could leave from the wrong one.`;
    }
    return "This chat has no network recorded. Sending is off because we can't tell where it would go.";
}

/** After the person's own message, a merged chat goes back to its default network this much later. */
const SETTLES = 30 * 60_000;

/** How far a clock may be ahead. A message dated later than this would stay the newest whatever came after it. */
const AHEAD = 5 * 60_000;

/** What decides where a message goes, besides the chats themselves. */
export interface RouteInput {
    now: number;
    replyToChatId?: string;
    /** Picked by the person, or kept because something is written already. */
    chosenChatId?: string;
    /** The default the person set for this merged chat. */
    preferredChatId?: string;
    /** The last message sent from here, which may not have arrived yet. */
    sent?: { chatId: string; at: number };
}

/** Whether what is known is enough to say which message came last. */
const isKnown = (c: Conversation, now: number): boolean =>
    !c.missing && c.chats.every(({ lastMessage: m }) => m === "none" || (m !== undefined && m.at <= now + AHEAD));

/** Where Beeper's apps would send: https://help.beeper.com/en_US/beeper-plus/merge-chats-getting-started-guide */
function usual(c: Conversation, { now, preferredChatId, sent }: RouteInput): [Chat, Because] | undefined {
    const preferred = c.chats.find((x) => x.id === preferredChatId);
    const candidates = c.chats.flatMap((chat) => [
        ...(chat.lastMessage && chat.lastMessage !== "none" ? [{ chat, ...chat.lastMessage }] : []),
        ...(sent?.chatId === chat.id ? [{ chat, at: sent.at, mine: true }] : []),
    ]);
    const last = candidates.reduce<{ chat: Chat; at: number; mine: boolean } | undefined>(
        (a, b) => (a && a.at >= b.at ? a : b),
        undefined,
    );
    if (last && candidates.some((x) => x.at === last.at && x.chat.id !== last.chat.id)) return undefined;
    const settled = !last || (last.mine && now - last.at >= SETTLES);
    if (preferred && settled) return [preferred, "default"];
    return last && [last.chat, "latest"];
}

/**
 * Decides where a message goes: to the network of the message it answers, else to the person's choice, else where a
 * merged chat would send in Beeper. A network that doesn't work is reported, never replaced by another.
 */
export function resolveRoute(c: Conversation, input: RouteInput): SendRoute {
    const toChat = (chat: Chat, because: Because): SendRoute =>
        chat.route.state === "clear"
            ? { ok: true, chatId: chat.id, accountId: chat.route.accountId, because }
            : { ok: false, reason: blockedReason(chat) ?? "", canChoose: c.chats.length > 1 };
    const find = (id: string) => c.chats.find((x) => x.id === id);

    if (input.replyToChatId) {
        const chat = find(input.replyToChatId);
        return chat
            ? toChat(chat, "reply")
            : { ok: false, reason: "The message you're replying to is no longer in this chat.", canChoose: false };
    }
    if (!c.merged) return toChat(c.chats[0], "only chat");
    if (input.chosenChatId) {
        const chat = find(input.chosenChatId);
        return chat
            ? toChat(chat, "your choice")
            : {
                  ok: false,
                  reason: "The network you chose is no longer part of this chat. Choose another.",
                  canChoose: true,
              };
    }
    const found = isKnown(c, input.now) ? usual(c, input) : undefined;
    return found ? toChat(...found) : { ok: false, reason: "Choose where to send.", canChoose: true };
}
