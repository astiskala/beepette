import type { Chat } from "../domain/types.ts";
import type { Organise } from "../source/source.ts";

/** Changes on screen that the server hasn't confirmed. Anything newer in the chat ends them. */
type Overlay = Partial<Pick<Chat, "archived" | "lowPriority" | "markedUnread" | "muted" | "unread" | "mentions">> & {
    pinned?: boolean;
    /** The newest message when the change was made. */
    after: string | undefined;
};

/** Shows changes to chats before the server confirms them. Each part ends once the server says the same. */
export class Overlays {
    private readonly held = new Map<string, Overlay>();

    /**
     * Holds a change to a chat, on top of those already held. Returns a way to end exactly this change, which says
     * whether it still showed.
     */
    add(chatId: string, change: Organise, after: string | undefined): () => boolean {
        const overlay: Overlay = { ...this.held.get(chatId), ...change, after };
        if (change.markedUnread === false) Object.assign(overlay, { unread: 0, mentions: 0 });
        this.held.set(chatId, overlay);
        return () => this.held.get(chatId) === overlay && this.held.delete(chatId);
    }

    /** Shows a change on a chat before the server confirms it. A newer message or the real change ends that. */
    apply(chat: Chat, latest: string | undefined): Chat {
        const overlay = this.held.get(chat.id);
        if (!overlay) return chat;
        const { pinned, after, ...rest } = overlay;
        if (after !== latest) {
            this.held.delete(chat.id);
            return chat;
        }
        const next: Chat = { ...chat, ...rest };
        if (pinned === false) delete next.pinOrder;
        else if (pinned) next.pinOrder ??= Number.MAX_SAFE_INTEGER;
        const same = (Object.keys(rest) as (keyof typeof rest)[]).every((k) => rest[k] === chat[k]);
        if (same && (pinned === undefined || pinned === (chat.pinOrder !== undefined))) this.held.delete(chat.id);
        return next;
    }
}
