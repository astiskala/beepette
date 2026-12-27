import type { Chat, Message } from "../domain/types.ts";
import { byChat, type Stage, type Unsent } from "../domain/unsent.ts";

/** The messages of an invented chat that haven't arrived. */
function unsentIn(messages: Message[], accountId: string): Unsent[] {
    let isStuck = false;
    const stageOf = ({ delivery, queuedId }: Message): Stage | undefined => {
        // One that is sent for the first time arrives at once.
        if (delivery === "accepted") return "held";
        if (queuedId === undefined) return undefined;
        if (delivery === "waiting") return isStuck ? "blocked" : "waiting";
        return delivery === "failed" || delivery === "unknown" || delivery === "sending" ? delivery : undefined;
    };
    return messages.flatMap((message) => {
        const stage = message.mine ? stageOf(message) : undefined;
        isStuck ||= stage === "failed" || stage === "unknown";
        return stage ? [{ message, accountId, stage }] : [];
    });
}

/** Keeps what the outbox lists of the invented chats. */
export class DemoOutbox {
    private readonly found = new Map<string, Unsent[]>();

    /** Works out again what it lists of one chat. */
    read(chat: Chat | undefined, messages: Message[] = []): void {
        if (chat?.route.state !== "clear") return;
        const found = unsentIn(messages, chat.route.accountId);
        if (found.length) this.found.set(chat.id, found);
        else this.found.delete(chat.id);
    }

    /** Everything it lists now. */
    list(): Unsent[] {
        return byChat([...this.found.values()].flat());
    }

    /** The queue id of the message that may leave a chat next, now that those before it are settled. */
    next(chatId: string): string | undefined {
        const first = this.found.get(chatId)?.find((u) => u.message.queuedId !== undefined);
        return first?.stage === "waiting" ? first.message.queuedId : undefined;
    }
}
