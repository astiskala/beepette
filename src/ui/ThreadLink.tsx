import { replyCount, type Thread } from "../domain/threads.ts";
import { inWords } from "../domain/text.ts";
import type { Message } from "../domain/types.ts";
import { Face } from "./bits.tsx";
import { openThread } from "./threads.ts";

/** Leads from the message that started a thread to its replies. */
export const ThreadLink = ({ m, thread: { count, people } }: { m: Message; thread: Thread }) => (
    <button
        type="button"
        onClick={() => openThread(m)}
        aria-label={`Open the thread with ${replyCount(count)}, last from ${inWords(people.map((p) => p.name))}`}
        className="mt-1 flex max-w-full items-center gap-1.5 rounded-md px-2 py-0.5 text-sm font-medium text-accent hover:bg-hover touch:min-h-11"
    >
        <span className="flex shrink-0 -space-x-1">
            {people.map((p) => (
                <span key={p.id} className="rounded-full ring-2 ring-page">
                    <Face name={p.name} picture={p.picture} size={20} />
                </span>
            ))}
        </span>
        <span className="truncate">{replyCount(count)}</span>
    </button>
);
