import { useState } from "react";
import { SearchSetting } from "./SearchSetting.tsx";
import { Fold, Way } from "./SettingParts.tsx";
import { useUi } from "./state.ts";

/**
 * The part of the settings that helps when something is wrong. It starts closed, because nothing in it is a choice, and
 * open for someone who was sent to the search index. What the index holds is only counted while it is open.
 */
export function Troubleshooting() {
    const [open, setOpen] = useState(useUi.getState().settingsAt === "search");
    return (
        <details className="mt-5" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
            <Fold>Troubleshooting</Fold>
            {open && (
                <>
                    <div className="mt-1 rounded-xl border border-line">
                        <Way label="Connection health" onClick={() => useUi.getState().set({ dialog: "health" })} />
                    </div>
                    <SearchSetting />
                </>
            )}
        </details>
    );
}
