import { isBad } from "../domain/standing.ts";
import type { Message } from "../domain/types.ts";
import { useSource } from "./data.ts";
import { useExplained } from "./useStanding.ts";

/** What the person can do about a message this browser still holds: send it again, if it won't go by itself, or drop it. */
export function UnsentButtons({
    m,
    id,
    about,
    onDrop,
}: {
    m: Message;
    /** Its id in the queue. */
    id: string;
    /** Tells the buttons of several messages apart for a screen reader. */
    about?: string;
    onDrop?: () => void;
}) {
    const source = useSource();
    const { explained, standing } = useExplained(m);
    const steps = explained?.steps ?? [];
    const button = "rounded-md px-2 py-1 font-medium hover:bg-hover disabled:opacity-60 touch:min-h-10 touch:px-3";
    const drop = m.edited ? "Drop the edit" : "Delete";
    const named = (label: string) => (about ? `${label}: ${about}` : undefined);
    if (!steps.includes("drop")) return null;
    return (
        <span className="flex gap-1 px-1 text-xs">
            {isBad(standing) && (
                <button
                    type="button"
                    className={button}
                    aria-label={named("Try again")}
                    disabled={!steps.includes("retry")}
                    onClick={() => source.retry(m.chatId, id)}
                >
                    Try again
                </button>
            )}
            <button
                type="button"
                className={button}
                aria-label={named(drop)}
                onClick={() => {
                    source.discard(m.chatId, id);
                    onDrop?.();
                }}
            >
                {drop}
            </button>
        </span>
    );
}
