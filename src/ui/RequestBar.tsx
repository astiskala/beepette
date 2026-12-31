import { networkIdOf, type Conversation } from "../domain/inbox.ts";
import { Label } from "./bits.tsx";
import { placeName, useInbox, useSnapshot, useSource } from "./data.ts";
import { answering, elsewhere, requestIn } from "./requests.ts";
import { useUi } from "./state.ts";
import { useTask } from "./useTask.ts";

/**
 * Says that a chat is a message request and what answering does, with ways to accept or delete it. Those are the
 * person's own steps, since the other side may be told.
 */
export function RequestBar({ c }: { c: Conversation }) {
    const source = useSource();
    const { dir } = useInbox();
    const { changes } = useSnapshot();
    const { busy, error, run } = useTask();
    const chat = requestIn(c);
    if (!chat) return null;
    const { requests, deleteChat } = chat.capabilities;
    const can = changes === "on" && chat.route.state === "clear";
    const network = dir.networks.get(networkIdOf(chat, dir.accounts) ?? "")?.name;
    return (
        <section aria-label="Message request" className="shrink-0 px-4 sm:px-6">
            <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-x-3 gap-y-2 border-t border-line py-2 text-sm">
                <div className="min-w-60 flex-1">
                    <p className="wrap-anywhere">
                        {chat.group ? "Group request" : "Message request"} on {placeName(chat, dir)}
                    </p>
                    <p className="text-soft">
                        {answering(chat.capabilities)} {elsewhere(network)}
                    </p>
                </div>
                {can && (
                    <div className="flex gap-2">
                        {/* A merged chat would be left with a hole in it. */}
                        {deleteChat && !c.merged && (
                            <button
                                type="button"
                                className="side-btn text-danger"
                                disabled={busy}
                                onClick={() => useUi.setState({ asking: { what: "delete", chatId: chat.id } })}
                            >
                                {chat.group ? "Leave and delete" : "Delete"}
                            </button>
                        )}
                        {requests?.button && (
                            <button
                                type="button"
                                className="side-btn"
                                disabled={busy}
                                onClick={() => run(() => source.accept(chat.id))}
                            >
                                <Label busy={busy} now="Accepting">
                                    Accept
                                </Label>
                            </button>
                        )}
                    </div>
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
