import { entryOf, type Narrow } from "../domain/findable.ts";
import { SearchIndex } from "../domain/search.ts";
import type { Message } from "../domain/types.ts";
import type { Found } from "../source/source.ts";

/** Searches messages with the same index that real ones use. */
export function searchIn(messages: Message[], query: string, chatIds?: string[], narrow: Narrow = {}): Found {
    const chats = chatIds && new Set(chatIds);
    const index = new SearchIndex();
    for (const m of messages) {
        const entry = entryOf(m);
        if (entry) index.put(entry);
    }
    return {
        ...index.find(query, { narrow, ...(chats && { chats }) }),
        count: index.reach(chats).count,
        whole: !!chats?.size,
    };
}
