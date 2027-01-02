/** @file Shows how a message stands: under it in its chat, and beside it in the list. */

import { AlarmClock, Eye, Timer } from "lucide-react";
import { isBad, labelOf, STANDINGS, type Standing } from "../domain/standing.ts";
import { inShort } from "../domain/text.ts";
import type { Message } from "../domain/types.ts";
import { clock, exact, reminderText } from "./format.ts";
import { useUi } from "./state.ts";
import { STANDING_ICONS, useStanding } from "./useStanding.ts";

/** Says what went wrong, or what holds a message up, and opens the rest of the story. */
function Trouble({ m, standing }: { m: Message; standing: Standing }) {
    const Icon = STANDING_ICONS[standing];
    const label = labelOf(m, standing);
    return (
        <span className={`min-w-0 ${m.mine ? "text-right" : ""}`}>
            <Icon size={13} className="mr-1 inline align-[-2px]" />
            {label}
            {standing === "unknown" && m.queuedId !== undefined
                ? ". Check in Beeper before trying again"
                : m.problem && isBad(standing) && `. ${m.problem}`}
            <button
                type="button"
                // As tall as a finger needs, without pushing the lines apart.
                className="ml-1.5 font-medium text-ink underline underline-offset-2 touch:-mx-1 touch:-my-2.5 touch:ml-0.5 touch:px-1 touch:py-2.5"
                onClick={() => useUi.setState({ about: m })}
            >
                Why?<span className="sr-only"> {label}</span>
            </button>
        </span>
    );
}

/** How far a message got, in the chat and in the list. That it was read says more than that it arrived. */
export function Reached({ seen, standing, group }: { seen?: string[]; standing: Standing; group: boolean }) {
    const Icon = seen?.length ? Eye : STANDING_ICONS[standing];
    const by = group ? `Seen by ${inShort(seen ?? [])}` : "Seen";
    const label = seen?.length ? by : STANDINGS[standing];
    return (
        <span title={label} className="flex items-center gap-1">
            <Icon size={13} role="img" aria-label={label} />
            {standing === "waiting" && <span aria-hidden>Waiting</span>}
        </span>
    );
}

/** The time of a message, how far it got, and its reminder. */
export function Status({ m, group, remindAt }: { m: Message; group: boolean; remindAt: number | undefined }) {
    const { standing, listed } = useStanding(m);
    const bad = isBad(standing);
    // One that only just left has nothing to explain.
    const stuck = bad || (listed && standing !== "sending" && !m.seen?.length);
    return (
        <span
            className={`mt-0.5 flex max-w-full flex-wrap items-center gap-x-1 px-3 text-xs ${m.mine ? "justify-end" : ""} ${bad ? "font-medium text-danger" : "text-soft"}`}
        >
            <time dateTime={new Date(m.at).toISOString()} title={exact(m.at)} className="shrink-0 tabular-nums">
                {clock(m.at)}
            </time>
            {remindAt !== undefined && (
                <span className="flex items-center gap-1" title={exact(remindAt)}>
                    <AlarmClock size={13} aria-hidden /> <span>{reminderText(remindAt)}</span>
                </span>
            )}
            {m.unencrypted && <span>Not encrypted</span>}
            {m.edited && <span>Edited</span>}
            {m.outdated && <span>Edited, but the new version can't be read yet</span>}
            {m.disappears && (
                <span title={m.disappears.at ? `Disappears ${exact(m.disappears.at)}` : "Disappearing message"}>
                    <Timer size={13} role="img" aria-label="Disappearing message" />
                </span>
            )}
            {standing &&
                (stuck ? (
                    <Trouble m={m} standing={standing} />
                ) : (
                    <Reached {...(m.seen && { seen: m.seen })} standing={standing} group={group} />
                ))}
        </span>
    );
}
