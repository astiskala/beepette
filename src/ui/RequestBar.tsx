import type { Conversation } from "../domain/inbox.ts";
import { placeName, useInbox, useSnapshot, useSource } from "./data.ts";
import { useTask } from "./useTask.ts";

/**
 * Says that a chat is a message request, with a way to accept it. That is the person's own step, since the other side
 * may be told.
 */
export function RequestBar({ c }: { c: Conversation }) {
    const source = useSource();
    const { dir } = useInbox();
    const { changes } = useSnapshot();
    const { busy, error, run } = useTask();
    const chat = c.chats.find((x) => x.aside === "request");
    const { requests } = chat?.capabilities ?? {};
    if (!chat || !requests || changes !== "on" || chat.route.state !== "clear") return null;
    return (
        <section aria-label="Message request" className="shrink-0 px-4 sm:px-6">
            <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                <p className="min-w-0 flex-1">
                    This is a message request on {placeName(chat, dir)}.{" "}
                    <span className="text-soft">
                        {requests.button ? "Replying accepts it too" : "Replying accepts it"}, and they may be told.
                    </span>
                </p>
                {requests.button && (
                    <button
                        type="button"
                        className="side-btn"
                        disabled={busy}
                        onClick={() => run(() => source.accept(chat.id))}
                    >
                        {busy ? "Accepting" : "Accept"}
                    </button>
                )}
                {error && (
                    <p role="alert" className="w-full text-danger">
                        {error}
                    </p>
                )}
            </div>
        </section>
    );
}
