/** @file Says how much of the chats Activity covers. */

import type { Collected } from "../domain/activity.ts";
import type { ListedThread } from "../domain/threadList.ts";
import type { Activity } from "../source/source.ts";
import type { Depth } from "./messageIndex.ts";

/** What is known of each message of a chat, since earlier versions kept less. */
export const keptOf = ({ related, threaded }: Depth): Pick<Depth, "related" | "threaded"> => ({
    ...(related ? { related } : {}),
    ...(threaded ? { threaded } : {}),
});

/** Whether every reply of a thread is known: all since its first message was read, and all of that can be read. */
function isComplete({ first }: ListedThread, depth: Depth | undefined, locked: number): boolean {
    if (!first || !depth?.threaded || locked) return false;
    return depth.from === null || first.at >= depth.at;
}

/** Adds to what was collected how far each chat was read, and what can't be read yet. */
export function coveredBy(
    found: Collected,
    chatIds: string[],
    depth: ReadonlyMap<string, Depth>,
    locked: ReadonlyMap<string, ReadonlySet<string>>,
): Omit<Activity, "cleared"> {
    const depths = chatIds.map((id) => depth.get(id));
    const lockedIn = (id: string) => locked.get(id)?.size ?? 0;
    const pending = depths.filter((d) => d && (!d.related || d.goal)).length;
    return {
        ...found,
        threads: found.threads.map((t) =>
            isComplete(t, depth.get(t.chatId), lockedIn(t.chatId)) ? { ...t, complete: true } : t,
        ),
        whole: depths.length > 0 && !pending && depths.every((d) => d?.from === null),
        pending,
        unsorted: depths.filter((d) => d && !d.threaded).length,
        locked: chatIds.reduce((n, id) => n + lockedIn(id), 0),
    };
}
