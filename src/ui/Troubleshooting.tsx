import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { SearchSetting } from "./SearchSetting.tsx";
import { useUi } from "./state.ts";

/**
 * The part of the settings that helps when something is wrong. It starts closed, because nothing in it is a choice, and
 * open for someone who was sent to the search index. What the index holds is only counted while it is open.
 */
export function Troubleshooting() {
    const [open, setOpen] = useState(useUi.getState().settingsAt === "search");
    return (
        <details className="mt-5" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
            <summary className="cursor-pointer text-sm font-medium">Troubleshooting</summary>
            {open && (
                <>
                    <button
                        type="button"
                        onClick={() => useUi.getState().set({ dialog: "health" })}
                        className="mt-2 flex min-h-11 w-full items-center justify-between gap-4 rounded-xl border border-line px-3 text-left text-sm font-medium hover:bg-hover"
                    >
                        Connection health
                        <ChevronRight size={16} className="shrink-0 text-soft" />
                    </button>
                    <SearchSetting />
                </>
            )}
        </details>
    );
}
