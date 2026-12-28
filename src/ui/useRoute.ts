import type { Conversation } from "../domain/inbox.ts";
import { resolveRoute, type SendRoute } from "../domain/route.ts";
import type { Chat, Message } from "../domain/types.ts";
import { useUi } from "./state.ts";
import { useNow } from "./useNow.ts";

/** Where a message would go now. An edit, a reply or a thread is bound to the chat of its message. */
export function useRoute(
    c: Conversation,
    bound: Pick<Message, "chatId"> | undefined,
): { route: SendRoute; target: Chat | undefined } {
    const held = useUi((s) => s.held[c.id]);
    const chosen = useUi((s) => s.routes[c.id]) ?? held;
    const preferred = useUi((s) => s.preferred[c.id]);
    const sent = useUi((s) => s.sentOn[c.id]);
    const now = useNow();
    const route = resolveRoute(c, {
        now,
        ...(preferred ? { preferredChatId: preferred } : {}),
        ...(sent ? { sent } : {}),
        ...(bound ? { replyToChatId: bound.chatId } : {}),
        ...(chosen ? { chosenChatId: chosen } : {}),
    });
    return { route, target: route.ok ? c.chats.find((x) => x.id === route.chatId) : undefined };
}
