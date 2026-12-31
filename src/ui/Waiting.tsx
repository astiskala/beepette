/** @file Loading indicators for buttons and pages, including those before the inbox. */

import { LoaderCircle } from "lucide-react";
import type { ReactNode } from "react";

/**
 * Turns for as long as something is on its way. It is only a picture, so words beside it or on its button say what that
 * is.
 */
export const Spinner = ({ size = 15 }: { size?: number }) => (
    <LoaderCircle aria-hidden size={size} className="shrink-0 animate-spin" />
);

/**
 * What a button says, and what it says while it is busy: other words if it has any, and always the sign to wait. It is
 * as wide as the longer of the two from the start, so that nothing beside it moves.
 */
export function Label({ busy, now, children }: { busy: boolean; now?: string; children: ReactNode }) {
    // Without other words these remain the name of the button.
    const hidden = now ? "invisible" : "opacity-0";
    return (
        <span className="grid place-items-center *:col-start-1 *:row-start-1">
            <span className={busy ? hidden : ""}>{children}</span>
            <span className={`flex items-center gap-2 ${busy ? "" : "invisible"}`}>
                {busy ? <Spinner /> : <span className="size-[15px]" />}
                {now}
            </span>
        </span>
    );
}

/** Words about something that is on its way. */
export const Waiting = ({ children }: { children: ReactNode }) => (
    <span className="inline-flex items-center gap-1.5">
        <Spinner size={13} />
        <span>{children}</span>
    </span>
);
