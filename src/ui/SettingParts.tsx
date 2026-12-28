/** @file What the settings are made of: groups, lines, switches and parts that fold away. */

import { ChevronRight } from "lucide-react";
import { useId, type ReactNode } from "react";
import { useUi, type UiState } from "./state.ts";

/** Settings that belong together, one to a line. */
export const Group = ({ title, children }: { title: string; children: ReactNode }) => (
    <section data-section={title} tabIndex={-1} className="mt-5">
        <h3 className="mb-1.5 px-1 text-xs font-semibold text-soft">{title}</h3>
        <div className="divide-y divide-line rounded-xl border border-line">{children}</div>
    </section>
);

/** The line that opens and closes what is folded away, with an arrow that says whether it is open. */
export const Fold = ({
    className = "",
    first = false,
    children,
}: {
    className?: string;
    /** It gets the focus when the settings open. */
    first?: boolean;
    children: ReactNode;
}) => (
    <summary data-first={first || undefined} className={`fold ${className}`}>
        <ChevronRight size={15} aria-hidden />
        {children}
    </summary>
);

/** A line that leads to another dialog. */
export const Way = ({ label, onClick }: { label: string; onClick: () => void }) => (
    <button
        type="button"
        onClick={onClick}
        className="flex min-h-11 w-full items-center justify-between gap-4 rounded-xl px-3 text-left text-sm font-medium hover:bg-hover touch:text-[0.9375rem]"
    >
        {label}
        <ChevronRight size={16} className="shrink-0 text-soft" />
    </button>
);

/** One setting: its name and what it means on the left, and the control on the right. */
export function Line({
    label,
    note,
    children,
}: {
    label: string;
    note?: string;
    children: (noteId?: string) => ReactNode;
}) {
    const id = useId();
    return (
        <div className="px-3 py-2.5 text-sm">
            <label className="flex min-h-6 items-center justify-between gap-4 font-medium touch:text-[0.9375rem]">
                <span className="min-w-0">{label}</span>
                {children(note && id)}
            </label>
            {note && (
                <p id={id} className="mt-0.5 pr-14 text-soft">
                    {note}
                </p>
            )}
        </div>
    );
}

/** A setting with a few choices. */
export function Choice<T extends string>({
    label,
    note,
    value,
    from,
    first,
    onChoose,
}: {
    label: string;
    note?: string;
    value: T;
    from: [T, string][];
    /** It gets the focus when the settings open. */
    first?: true;
    onChoose: (value: T) => void;
}) {
    return (
        <Line label={label} {...(note ? { note } : {})}>
            {(noteId) => (
                <select
                    data-first={first}
                    value={value}
                    aria-describedby={noteId}
                    onChange={(e) => {
                        const chosen = from.find(([v]) => v === e.target.value)?.[0];
                        if (chosen) onChoose(chosen);
                    }}
                    className="choice"
                >
                    {from.map(([v, name]) => (
                        <option key={v} value={v}>
                            {name}
                        </option>
                    ))}
                </select>
            )}
        </Line>
    );
}

/** The settings that are only on or off. */
type Switch = { [K in keyof UiState]: UiState[K] extends boolean ? K : never }[keyof UiState];

/** A setting that is on or off. */
export function Toggle({ of, label, note }: { of: Switch; label: string; note?: string }) {
    const on = useUi((s) => s[of]);
    const set = useUi((s) => s.set);
    return (
        <Line label={label} {...(note ? { note } : {})}>
            {(noteId) => (
                <input
                    type="checkbox"
                    checked={on}
                    aria-describedby={noteId}
                    onChange={(e) => set({ [of]: e.target.checked })}
                    className="switch"
                />
            )}
        </Line>
    );
}
