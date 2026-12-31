/** @file What shows while chats and their messages are on their way. */

import { useEffect, useState } from "react";
import { useSnapshot } from "./data.ts";
import { minutes } from "./format.ts";

/** After this many seconds, a wait needs another word that nothing is wrong. */
const LONG = 60;

/** The seconds since this first showed. */
function useSeconds(): number {
    const [since] = useState(() => Date.now());
    const [now, setNow] = useState(since);
    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
    }, []);
    return Math.max(0, now - since) / 1000;
}

/**
 * Says that the first chats are on their way. Beeper sends them all in one answer and nothing before it, so there is
 * no progress to show, only how long it has taken.
 */
export function FirstLoad() {
    const { status } = useSnapshot();
    const seconds = useSeconds();
    const offline = status.kind === "offline";
    return (
        <div className="mx-auto max-w-sm text-center">
            <h2 className="text-title font-semibold text-ink">
                {offline ? "Your chats aren't here yet" : "Getting your chats"}
            </h2>
            {offline ? (
                <p className="mt-2 text-sm text-danger">{status.text}</p>
            ) : (
                <>
                    <p className="mt-2 text-sm text-soft">
                        You're signed in, and Beeper is gathering your chats. With many chats this can take a few
                        minutes. It only happens the first time.
                    </p>
                    <div
                        role="progressbar"
                        aria-label="Getting your chats"
                        className="mt-5 h-1 overflow-hidden rounded-full bg-line"
                    >
                        <div className="on-its-way h-full w-1/3 rounded-full bg-accent" />
                    </div>
                    <p className="mt-2 text-xs text-soft tabular-nums">
                        {seconds < LONG
                            ? `${minutes(seconds)} so far`
                            : `Still working, ${minutes(seconds)} so far. Keep this page open.`}
                    </p>
                    <p className="mt-5 text-sm text-soft">
                        Next, you'll verify this browser with another Beeper device or your recovery key.
                    </p>
                </>
            )}
        </div>
    );
}

/** Stands where people to pick from will be, in rows as high as theirs. */
export const ComingPeople = () => (
    <div aria-hidden="true" className="late">
        <div className="animate-pulse">
            {[45, 60, 35, 50].map((width, i) => (
                <div key={i} className="flex h-12 items-center gap-3 px-2">
                    <span className="size-8 shrink-0 rounded-full bg-line" />
                    <span className="h-2.5 rounded-full bg-line" style={{ width: `${width}%` }} />
                </div>
            ))}
        </div>
    </div>
);

/** Stands where the rows of the chat list will be. */
export const ComingRows = () => (
    <div aria-hidden="true" className="animate-pulse">
        {[60, 45, 70, 50, 65, 40, 55, 48].map((width, i) => (
            <div key={i} className="flex h-15 items-center gap-3.5 px-2.5">
                <span className="size-10 shrink-0 rounded-full bg-line" />
                <span className="min-w-0 flex-1 space-y-2">
                    <span className="block h-2.5 rounded-full bg-line" style={{ width: `${width}%` }} />
                    <span className="block h-2 rounded-full bg-line" style={{ width: `${width + 20}%` }} />
                </span>
            </div>
        ))}
    </div>
);

/** Stands where the messages of a chat will be, when there is nothing else to show in it yet. */
export const ComingMessages = () => (
    <div aria-hidden="true" className="late">
        <div className="flex animate-pulse flex-col gap-2">
            {[55, 40, -35, 60, -50, -25, 45].map((width, i) => (
                <span
                    key={i}
                    // Below zero it stands on the person's own side.
                    className={`h-10 rounded-2xl bg-line ${width < 0 ? "self-end" : ""}`}
                    style={{ width: `${Math.abs(width)}%` }}
                />
            ))}
        </div>
    </div>
);
