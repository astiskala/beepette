import { searchable } from "../domain/preview.ts";
import { SearchIndex } from "../domain/search.ts";
import type { Message } from "../domain/types.ts";
import type { Found } from "../source/source.ts";

/** Searches messages with the same index that real ones use. */
export function searchIn(messages: Message[], query: string, chatIds?: string[]): Found {
    const chats = chatIds && new Set(chatIds);
    const index = new SearchIndex();
    for (const { chatId, id, at, senderName: sender, body } of messages) {
        const text = searchable(body);
        if (text) index.put({ chatId, id, at, sender, text });
    }
    return { ...index.find(query, chats), count: index.reach(chats).count, whole: !!chats };
}
