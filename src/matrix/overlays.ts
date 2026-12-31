import type { Chat } from "../domain/types.ts";
import type { Organise } from "../source/source.ts";

/** What a change makes of a chat on screen. */
type Look = Partial<Pick<Chat, "archived" | "lowPriority" | "markedUnread" | "muted" | "unread" | "mentions">> & {
    pinned?: boolean;
};

/** A change on screen that the server hasn't confirmed. Anything newer in the chat ends it. */
interface Overlay {
    look: Look;
    /** The newest message when the change was made. */
    after: string | undefined;
}

/** Shows changes to chats before the server confirms them. */
export class Overlays {
    /** By chat, in the order they were made. Each ends by itself, so one that fails takes no other with it. */
    private readonly held = new Map<string, Overlay[]>();

    /** Holds a change to a chat. Returns a way to end exactly this one, which says whether it still showed. */
    add(chatId: string, change: Organise, after: string | undefined): () => boolean {
        const look: Look = { ...change, ...(change.markedUnread === false ? { unread: 0, mentions: 0 } : {}) };
        const overlay = { look, after };
        this.held.set(chatId, [...(this.held.get(chatId) ?? []), overlay]);
        return () => {
            const all = this.held.get(chatId) ?? [];
            this.keep(
                chatId,
                all.filter((o) => o !== overlay),
            );
            return all.includes(overlay);
        };
    }

    /** Holds only these changes to a chat from now on. */
    private keep(chatId: string, overlays: Overlay[]): void {
        if (overlays.length) this.held.set(chatId, overlays);
        else this.held.delete(chatId);
    }

    /** Shows the changes on a chat before the server confirms them. A newer message or the real change ends that. */
    apply(chat: Chat, latest: string | undefined): Chat {
        const current = (this.held.get(chat.id) ?? []).filter((o) => o.after === latest);
        const { pinned, ...rest } = current.reduce<Look>((all, o) => ({ ...all, ...o.look }), {});
        const next: Chat = { ...chat, ...rest };
        if (pinned === false) delete next.pinOrder;
        else if (pinned) next.pinOrder ??= Number.MAX_SAFE_INTEGER;
        const same = (Object.keys(rest) as (keyof typeof rest)[]).every((k) => rest[k] === chat[k]);
        const done = same && (pinned === undefined || pinned === (chat.pinOrder !== undefined));
        this.keep(chat.id, done ? [] : current);
        return done ? chat : next;
    }
}
