import type { MouseEvent } from "react";
import type { Conversation } from "../domain/inbox.ts";
import type { Message } from "../domain/types.ts";
import { dateName } from "./format.ts";
import { useUi } from "./state.ts";
import { goToDay } from "./useJump.ts";

/** Stops looking. The button goes away with that, so the messages take the focus. */
const stop = (e: MouseEvent<HTMLElement>) => {
    e.currentTarget.closest<HTMLElement>("[role=log]")?.focus({ preventScroll: true });
    useUi.setState({ target: undefined, jump: undefined });
};

/** Says that older messages are being loaded to get to one of them or to a day, how far that is, and lets the person stop it. */
export function Seeking({
    c,
    message,
    oldest,
}: {
    c: Conversation;
    /** It is after a message, such as a search result. */
    message: boolean;
    oldest: Message | undefined;
}) {
    const jump = useUi((s) => (s.jump?.convo === c.id ? s.jump : undefined));
    if (!message && !jump) return null;
    const day = jump && dateName(jump.day.from);
    const button = "shrink-0 rounded-md px-2 py-1 font-medium hover:bg-hover";
    return (
        <div className="sticky top-3 z-20 flex h-0 justify-center">
            <div className="flex h-fit min-h-9 items-center gap-1 rounded-lg border border-line bg-page py-1 pr-1 pl-3 text-sm shadow-lg">
                <div className="mr-1">
                    <p role="status">
                        {!day
                            ? "Going back to that message"
                            : jump.paused
                              ? `Still not at ${day}`
                              : `Going back to ${day}`}
                    </p>
                    {/* Outside the status, or a screen reader would read out every step. */}
                    {jump && oldest && <p className="text-xs text-soft">Loaded back to {dateName(oldest.at)}</p>}
                </div>
                {jump?.paused && (
                    <button type="button" className={button} onClick={() => goToDay(c, jump.day)}>
                        Keep looking
                    </button>
                )}
                <button type="button" className={button} onClick={stop}>
                    Stop
                </button>
            </div>
        </div>
    );
}
