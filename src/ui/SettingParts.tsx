/** @file What the settings are made of: groups, lines and switches. */

import { useId, type ReactNode } from "react";
import { useUi, type UiState } from "./state.ts";

/** Settings that belong together, one to a line. */
export const Group = ({ title, children }: { title: string; children: ReactNode }) => (
    <section className="mt-5">
        <h3 className="mb-1.5 px-1 text-xs font-semibold text-soft">{title}</h3>
        <div className="divide-y divide-line rounded-xl border border-line">{children}</div>
    </section>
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
            <label className="flex min-h-6 items-center justify-between gap-4 font-medium">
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
