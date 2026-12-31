import { useId, useState } from "react";
import { span } from "../domain/allowed.ts";
import type { Chat, ChatTimer } from "../domain/types.ts";
import { Label } from "./bits.tsx";
import { useSnapshot, useSource } from "./data.ts";
import { useTask } from "./useTask.ts";

/** A day in seconds. */
const DAY = 86_400;
/** The times to offer, in seconds, for networks that take any time. */
const USUAL = [DAY, 7 * DAY, 90 * DAY];

/** Says when messages disappear, counted from sending or from reading. */
const after = ({ seconds, from }: ChatTimer) =>
    `${span(seconds)} after they are ${from === "sending" ? "sent" : "read"}`;
/** Names a timer, to tell which choice is picked. */
const keyOf = (t: ChatTimer | undefined) => (t ? `${t.from} ${t.seconds}` : "");

/** When new messages in a chat go away, and a way to change it where the network has one. */
export function TimerSetting({ chat }: { chat: Chat }) {
    const source = useSource();
    const { changes } = useSnapshot();
    const id = useId();
    const [picked, setPicked] = useState<string>();
    const { busy, error, run } = useTask();
    const { timers } = chat.capabilities;
    if (!timers || changes !== "on" || chat.route.state !== "clear") {
        return chat.timer ? (
            <p className="mt-2 text-xs text-soft">New messages disappear {after(chat.timer)}.</p>
        ) : null;
    }
    const offered = timers.from.flatMap((from) => (timers.seconds ?? USUAL).map((seconds) => ({ seconds, from })));
    const now = keyOf(chat.timer);
    // The one in use may be one that can't be chosen any more.
    const known = !chat.timer || offered.some((t) => keyOf(t) === now);
    const options = [...(chat.timer && !known ? [chat.timer] : []), ...offered];
    const value = picked ?? now;
    const save = async () => {
        await source.setTimer(
            chat.id,
            options.find((t) => keyOf(t) === value),
        );
        setPicked(undefined);
    };
    return (
        <div className="mt-3 text-sm">
            <label htmlFor={id} className="block font-medium">
                New messages disappear
            </label>
            <div className="mt-1 flex gap-2">
                <select
                    id={id}
                    value={value}
                    disabled={busy}
                    aria-describedby={`${id}-who`}
                    onChange={(e) => setPicked(e.target.value)}
                    className="field"
                >
                    <option value="">Never</option>
                    {options.map((t) => (
                        <option key={keyOf(t)} value={keyOf(t)}>
                            {after(t)}
                        </option>
                    ))}
                </select>
                {value !== now && (
                    <button type="button" className="side-btn" disabled={busy} onClick={() => run(save)}>
                        <Label busy={busy} now="Saving">
                            Save
                        </Label>
                    </button>
                )}
            </div>
            <p id={`${id}-who`} className="mt-1 text-xs text-soft">
                This applies to everyone in the chat, and they may be told.
            </p>
            {error && (
                <p role="alert" className="mt-1 text-xs text-danger">
                    {error}
                </p>
            )}
        </div>
    );
}
