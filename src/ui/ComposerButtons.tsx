/** @file The buttons beside the message box that attach files and make polls. */

import { ChartBar, Paperclip } from "lucide-react";
import { useRef, useState } from "react";
import type { Conversation as Convo } from "../domain/inbox.ts";
import type { Chat } from "../domain/types.ts";
import { LocationButton } from "./ComposerTools.tsx";
import { useSnapshot } from "./data.ts";
import { PollDialog } from "./Poll.tsx";
import { noteSent } from "./sending.ts";
import { addFiles } from "./tray.ts";

/** The button that picks files to attach. */
export function AttachButton({ convo, disabled }: { convo: string; disabled: boolean }) {
    const input = useRef<HTMLInputElement>(null);
    return (
        <>
            <input
                ref={input}
                type="file"
                multiple
                hidden
                aria-label="Files to attach"
                onChange={(e) => {
                    void addFiles(convo, [...(e.target.files ?? [])]);
                    e.target.value = "";
                }}
            />
            <button
                type="button"
                aria-label="Attach files"
                title="Attach files"
                disabled={disabled}
                onClick={() => input.current?.click()}
                className="icon-btn disabled:opacity-40"
            >
                <Paperclip size={17} />
            </button>
        </>
    );
}

/** The button that starts a poll, for networks that have them. */
function PollButton({ c, chat, place }: { c: Convo; chat: Chat; place: string }) {
    // Kept from when it was opened, so that a new message can't send the poll elsewhere.
    const [open, setOpen] = useState<{ chat: Chat; place: string }>();
    const { changes } = useSnapshot();
    if (changes !== "on" || !chat.capabilities.polls) return null;
    return (
        <>
            <button
                type="button"
                className="icon-btn"
                aria-label="Make a poll"
                title="Make a poll"
                onClick={() => setOpen({ chat, place })}
            >
                <ChartBar size={17} />
            </button>
            {open && <PollDialog {...open} onSent={() => noteSent(c, open.chat)} onClose={() => setOpen(undefined)} />}
        </>
    );
}

/** What can be sent besides words and files. */
export const NewKinds = ({ c, chat, place }: { c: Convo; chat: Chat | undefined; place: string }) =>
    chat && (
        <>
            <PollButton c={c} chat={chat} place={place} />
            <LocationButton chat={chat} place={place} onSent={(to) => noteSent(c, to)} />
        </>
    );
