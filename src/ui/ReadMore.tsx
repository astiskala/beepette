import { useState } from "react";
import { Label } from "./bits.tsx";
import { useSource } from "./data.ts";
import type { useTask } from "./useTask.ts";

/** The button to look through more: older messages, or any at all after the index was cleared. */
export function ReadMore({
    found: { whole, cleared = false },
    task: { busy, run },
    further,
    className,
}: {
    found: { whole: boolean; cleared?: boolean };
    task: Pick<ReturnType<typeof useTask>, "busy" | "run">;
    further: () => Promise<void>;
    className: string;
}) {
    const { searchCare } = useSource();
    // The index no longer counts as cleared once a rebuild begins, so what was pressed is kept.
    const [rebuilding, setRebuilding] = useState(false);
    if (whole) return null;
    const waiting = rebuilding ? "Rebuilding the index" : "Loading older messages";
    const press = () => {
        setRebuilding(cleared);
        run(cleared ? () => searchCare.rebuild() : further);
    };
    const label = cleared ? "Rebuild the index" : "Look further back";
    return (
        <button type="button" disabled={busy} onClick={press} className={className}>
            <Label busy={busy} now={waiting}>
                {label}
            </Label>
        </button>
    );
}
