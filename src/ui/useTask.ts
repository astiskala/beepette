import { useState } from "react";
import { wordsOf } from "./notice.ts";

/**
 * Runs a request for a form. It says whether one is under way, for the form to wait, and keeps the error of the last
 * one.
 */
export function useTask(): { busy: boolean; error: string; run: (f: () => Promise<void>) => void } {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    return {
        busy,
        error,
        run: (f) => {
            setBusy(true);
            setError("");
            f()
                .catch((e: unknown) => setError(wordsOf(e, "Something went wrong. Try again.")))
                .finally(() => setBusy(false));
        },
    };
}
