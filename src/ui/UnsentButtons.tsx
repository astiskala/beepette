import type { Message } from "../domain/types.ts";
import { useSnapshot, useSource } from "./data.ts";

/** What the person can do about a message this browser still holds. */
export function UnsentButtons({
    m,
    id,
    retry,
    about,
}: {
    m: Message;
    /** Its id in the queue. */
    id: string;
    /** It can be sent again. One that still goes out by itself can only be dropped. */
    retry: boolean;
    /** Tells the buttons of several messages apart for a screen reader. */
    about?: string;
}) {
    const source = useSource();
    const { changes } = useSnapshot();
    const button = "rounded-md px-2 py-1 font-medium hover:bg-hover disabled:opacity-60 touch:min-h-10 touch:px-3";
    const drop = m.edited ? "Drop the edit" : "Delete";
    const named = (label: string) => (about ? `${label}: ${about}` : undefined);
    return (
        <span className="flex gap-1 px-1 text-xs">
            {retry && (
                <button
                    type="button"
                    className={button}
                    aria-label={named("Try again")}
                    disabled={changes !== "on"}
                    onClick={() => source.retry(m.chatId, id)}
                >
                    Try again
                </button>
            )}
            <button
                type="button"
                className={button}
                aria-label={named(drop)}
                onClick={() => source.discard(m.chatId, id)}
            >
                {drop}
            </button>
        </span>
    );
}
