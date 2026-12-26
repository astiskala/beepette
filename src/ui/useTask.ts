import { useState } from "react";
import { wordsOf } from "./notice.ts";

/** Runs one request at a time and keeps its error for the form. */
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
