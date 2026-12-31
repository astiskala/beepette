/** @file Counts transitions in a signed-in tab. Only fixed names and small integers can enter a batch. */
import { useSharing, useUi, type UiState } from "./state.ts";

/** Which features just opened or changed. The Worker refuses a batch with a name it doesn't know. A search result counts only when chosen from search. */
export function changes(s: UiState, p: UiState) {
    return {
        search: s.dialog === "search" && p.dialog !== "search",
        result: p.dialog === "search" && !!s.results && s.results !== p.results,
        palette: s.dialog === "palette" && p.dialog !== "palette",
        settings: s.dialog === "settings" && p.dialog !== "settings",
        newChat: s.dialog === "new" && p.dialog !== "new",
        activity: s.view === "activity" && p.view !== s.view,
        outbox: s.view === "outbox" && p.view !== s.view,
        archive: s.view === "archive" && p.view !== s.view,
        thread: !!s.thread && s.thread.root !== p.thread?.root,
        date: !!s.jump && !p.jump,
        forward: !!s.forwarding && !p.forwarding,
        merge: !!s.merging && !p.merging,
        reactions: !!s.reacting && !p.reacting,
        photo: !!s.viewing && !p.viewing,
        details: s.details && !p.details,
        theme: s.theme !== p.theme,
        density: s.density !== p.density,
    };
}

/** The current UTC day. */
const utcDay = () => new Date().toISOString().slice(0, 10);

/**
 * Each active tab contributes once per UTC day to the denominator and once to each feature's reach. `send` says whether
 * the browser took the batch. Otherwise the counts wait in memory for the next try that day.
 */
export function countUsage(send: (body: string) => boolean): () => void {
    const seen = new Set<string>();
    const counts = new Map<string, [number, number]>();
    let day = "";
    const clear = () => {
        counts.clear();
        seen.clear();
    };
    const flush = () => {
        if (!counts.size) return;
        if (day !== utcDay() || send(JSON.stringify(Object.fromEntries(counts)))) counts.clear();
    };
    const add = (key: string) => {
        const [n, first] = counts.get(key) ?? [0, Number(!seen.has(key))];
        counts.set(key, [Math.min(255, n + 1), first]);
        seen.add(key);
    };
    const stop = useUi.subscribe((s, p) => {
        if (!useSharing.getState()) return;
        const today = utcDay();
        if (today !== day) {
            clear();
            day = today;
        }
        for (const [key, changed] of Object.entries(changes(s, p))) {
            if (changed) add(key);
        }
        if (!seen.has("active") && (counts.size || (s.selected && s.selected !== p.selected))) add("active");
    });
    const reset = useSharing.subscribe(clear);
    const hidden = () => {
        if (document.visibilityState === "hidden") flush();
    };
    const timer = setInterval(flush, 60000);
    document.addEventListener("visibilitychange", hidden);
    return () => {
        stop();
        reset();
        clearInterval(timer);
        document.removeEventListener("visibilitychange", hidden);
        clear();
    };
}
