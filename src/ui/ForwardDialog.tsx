import { useState } from "react";
import { forwardOptions } from "../domain/inbox.ts";
import type { Message } from "../domain/types.ts";
import { ConversationFace } from "./bits.tsx";
import { placesOf, useInbox, useSource } from "./data.ts";
import { forward } from "./forwarding.ts";
import { Modal } from "./Modal.tsx";
import { useUi } from "./state.ts";

/** Closes the dialog. */
const close = () => useUi.getState().set({ forwarding: undefined });

/** Lets the person pick the chat that a message goes to. */
function Picker({ m }: { m: Message }) {
    const source = useSource();
    const { all, dir } = useInbox();
    const [query, setQuery] = useState("");
    const options = forwardOptions(all, query);
    return (
        <div className="flex max-h-[76vh] flex-col p-5">
            <h2 className="text-title font-semibold">Forward to</h2>
            <p className="mt-1 text-sm text-soft">
                It goes as a message of your own. You can look it over before you send it.
            </p>
            <input
                // The dialog opens to search.
                autoFocus
                type="search"
                aria-label="Find a chat"
                placeholder="Find a chat"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="mt-3 h-9 shrink-0 rounded-lg border border-edge bg-transparent px-3 text-sm placeholder:text-soft"
            />
            <div role="group" aria-label="Chats" className="mt-2 min-h-24 flex-1 overflow-y-auto text-sm">
                {options.map((c) => (
                    <button
                        key={c.id}
                        type="button"
                        className="pick flex min-h-11 w-full items-center gap-3.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-hover"
                        onClick={() => {
                            close();
                            void forward(source, m, c);
                        }}
                    >
                        <ConversationFace c={c} size={28} />
                        <span className="min-w-0 flex-1 truncate">{c.name}</span>
                        <span className="max-w-[45%] truncate text-xs text-soft">
                            {placesOf(c, dir).short}
                            {c.archived && ", archived"}
                        </span>
                    </button>
                ))}
                {options.length === 0 && <p className="py-6 text-center text-soft">No chat with that name.</p>}
            </div>
            <div className="mt-4 flex justify-end text-sm font-medium">
                <button type="button" className="rounded-lg px-3 py-1.5 hover:bg-hover" onClick={close}>
                    Cancel
                </button>
            </div>
        </div>
    );
}

/** The dialog to forward a message. Shows nothing until one is being forwarded. */
export function ForwardDialog() {
    const m = useUi((s) => s.forwarding);
    return m ? (
        <Modal label="Forward a message" onClose={close} className="my-auto w-[min(28rem,calc(100vw-2rem))]">
            <Picker m={m} />
        </Modal>
    ) : null;
}
