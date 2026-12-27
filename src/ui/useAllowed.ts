import { allowedFor, type Allowed } from "../domain/allowed.ts";
import type { Conversation } from "../domain/inbox.ts";
import type { Message } from "../domain/types.ts";
import { useSnapshot } from "./data.ts";
import { useNow } from "./useNow.ts";

/** Tells what the person can do to each message of a conversation now. */
export function useAllowed(c: Conversation): (m: Message) => Allowed {
    const on = useSnapshot().changes === "on";
    const now = useNow();
    return (m) =>
        allowedFor(
            m,
            c.chats.find((x) => x.id === m.chatId),
            on,
            now,
        );
}
