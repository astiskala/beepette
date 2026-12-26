import { useRef, useState } from "react";
import type { ArchiveRules } from "../domain/autoArchive.ts";
import { dueNow } from "./autoArchive.ts";
import { useInbox, useSource } from "./data.ts";
import { useUi } from "./state.ts";

const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
type Choice = [number, string];
const ANSWERED: Choice[] = [
    [0, "Never"],
    [10 * MINUTE, "After 10 minutes"],
    [60 * MINUTE, "After 1 hour"],
    [DAY, "After 1 day"],
];
const QUIET: Choice[] = [
    [0, "Never"],
    [DAY, "After 1 day"],
    [3 * DAY, "After 3 days"],
    [7 * DAY, "After 1 week"],
    [14 * DAY, "After 2 weeks"],
    [28 * DAY, "After 4 weeks"],
];

/** One rule, with the times to choose from. */
function Rule(props: {
    label: string;
    value: number;
    choices: Choice[];
    onPick: (value: number, from: HTMLElement) => void;
}) {
    const { label, value, choices, onPick } = props;
    return (
        <label className="mt-2 flex items-center justify-between gap-3 text-sm max-[490px]:flex-col max-[490px]:items-stretch max-[490px]:gap-1.5">
            {label}
            <select
                value={value}
                onChange={(e) => onPick(Number(e.target.value), e.target)}
                className="h-8 min-w-0 max-w-full rounded-lg border border-edge bg-page px-2"
            >
                {choices.map(([ms, name]) => (
                    <option key={ms} value={ms}>
                        {name}
                    </option>
                ))}
            </select>
        </label>
    );
}

/** The rules for archiving by itself. One that would clear chats out right away says how many, and asks first. */
export function ArchiveSetting() {
    const source = useSource();
    const { all } = useInbox();
    const { archiveAnswered: answered, archiveQuiet: quiet, set } = useUi();
    const [asked, setAsked] = useState<ArchiveRules>();
    const from = useRef<HTMLElement>(null);
    const shown = asked ?? { answered, quiet };
    const count = asked ? dueNow(source, all, asked).length : 0;
    const apply = (rules: ArchiveRules) => {
        set({ archiveAnswered: rules.answered, archiveQuiet: rules.quiet });
        setAsked(undefined);
    };
    /** The question goes away with its buttons, so the focus returns to what raised it. */
    const answer = (rules?: ArchiveRules) => {
        if (rules) apply(rules);
        setAsked(undefined);
        from.current?.focus();
    };
    const pick = (change: Partial<ArchiveRules>, by: HTMLElement) => {
        from.current = by;
        const next = { ...shown, ...change };
        const less = (a: number, b: number) => a === 0 || (b > 0 && a >= b);
        const milder = less(next.answered, answered) && less(next.quiet, quiet);
        if (milder || !dueNow(source, all, next).length) apply(next);
        else setAsked(next);
    };
    return (
        <section className="mt-4" aria-label="Automatic archiving">
            <h3 className="text-sm font-medium">Automatic archiving</h3>
            <Rule
                label="Chats where you wrote last"
                value={shown.answered}
                choices={ANSWERED}
                onPick={(value, by) => pick({ answered: value }, by)}
            />
            <Rule
                label="Read chats with nothing new"
                value={shown.quiet}
                choices={QUIET}
                onPick={(value, by) => pick({ quiet: value }, by)}
            />
            {asked && (
                <div role="alert" className="mt-2 rounded-lg bg-tint px-3 py-2 text-sm">
                    <p>
                        {count === 1 ? "1 chat" : `${count} chats`} in your inbox will be archived now, in all your
                        Beeper apps.
                    </p>
                    <div className="mt-2 flex gap-2">
                        <button
                            type="button"
                            onClick={() => answer(asked)}
                            className="h-8 rounded-lg bg-accent px-3 font-medium text-on-accent"
                        >
                            Turn on
                        </button>
                        <button
                            type="button"
                            onClick={() => answer()}
                            className="h-8 rounded-lg border border-edge px-3 font-medium hover:bg-hover"
                        >
                            Cancel
                        </button>
                    </div>
                </div>
            )}
            <p className="mt-1.5 text-sm text-soft">
                Only while Beepette is open in this browser. Unread and pinned chats stay, and so do those with a draft
                or a reminder. A new message brings a chat back.
            </p>
        </section>
    );
}
