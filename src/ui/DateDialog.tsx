import { useState } from "react";
import type { Conversation } from "../domain/inbox.ts";
import { fieldOf } from "../domain/searchFilter.ts";
import { dayFrom } from "../domain/timeline.ts";
import { Modal } from "./Modal.tsx";
import { useUi } from "./state.ts";
import { goToDay } from "./useJump.ts";

/** Closes the dialog. */
const close = () => useUi.setState({ dialog: undefined });

/** Asks which day of a chat to go to, with the browser's own calendar. */
export function DateDialog({ c }: { c: Conversation }) {
    const [today] = useState(() => fieldOf(Date.now()));
    const [date, setDate] = useState(today);
    return (
        <Modal label="Go to a date" onClose={close} className="my-auto w-[min(22rem,calc(100vw-2rem))]">
            <form
                className="p-5"
                onSubmit={(e) => {
                    e.preventDefault();
                    const day = dayFrom(date);
                    if (!day) return;
                    close();
                    goToDay(c, day);
                }}
            >
                <h2 className="text-title font-semibold">Go to a date</h2>
                <label className="mt-3 block text-sm">
                    <span className="mb-1 block text-soft">Show the messages from</span>
                    <input
                        type="date"
                        data-first
                        required
                        max={today}
                        value={date}
                        onChange={(e) => setDate(e.target.value)}
                        className="h-9 w-full rounded-lg border border-edge bg-page px-2.5 touch:h-11 touch:text-base"
                    />
                </label>
                <p className="mt-2 text-xs text-soft">Going back in your browser returns you to where you are now.</p>
                <div className="mt-4 flex justify-end gap-2 text-sm font-medium">
                    <button type="button" className="rounded-lg px-3 py-1.5 hover:bg-hover" onClick={close}>
                        Cancel
                    </button>
                    <button type="submit" className="rounded-lg bg-accent px-3 py-1.5 text-on-accent">
                        Go
                    </button>
                </div>
            </form>
        </Modal>
    );
}
