import { useCallback, useEffect, useRef, useState, type FocusEvent } from "react";
import type { Coverage } from "../source/source.ts";
import { Label, Waiting } from "./bits.tsx";
import { useSnapshot, useSource } from "./data.ts";
import { dateName, fileSize } from "./format.ts";
import { wordsOf } from "./notice.ts";
import { useTask } from "./useTask.ts";

/** How long to wait before asking again what the index holds, in milliseconds. */
const EVERY = { busy: 500, idle: 5000 };
const whole = new Intl.NumberFormat();

/** What the index holds, kept up to date while the settings are open, and a way to ask at once. */
function useCoverage(working: boolean): { now?: Coverage; error: string; ask: () => Promise<void> } {
    const { searchCare } = useSource();
    const [now, setNow] = useState<Coverage>();
    const [error, setError] = useState("");
    const ask = useCallback(
        () =>
            searchCare.coverage().then(
                (c) => {
                    setNow(c);
                    setError("");
                },
                (e: unknown) => setError(wordsOf(e, "Couldn't look at the search index.")),
            ),
        [searchCare],
    );
    const busy = working || !!now?.progress;
    useEffect(() => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        let over = false;
        // Each question waits for the answer to the one before, since a large index can take a moment.
        const next = () =>
            void ask().then(() => {
                if (!over) timer = setTimeout(next, busy ? EVERY.busy : EVERY.idle);
            });
        next();
        return () => {
            over = true;
            clearTimeout(timer);
        };
    }, [ask, busy]);
    return { ...(now ? { now } : {}), error, ask };
}

/**
 * Pressing a button here often replaces it with something else. The focus then goes to the button marked `data-next`,
 * so that the keyboard doesn't lose its place. Returns what the box needs for that.
 */
function useKeptFocus(state: string) {
    const ref = useRef<HTMLDivElement>(null);
    const held = useRef(false);
    useEffect(() => {
        const box = ref.current;
        if (held.current && box && !box.contains(document.activeElement)) {
            box.querySelector<HTMLElement>("[data-next]")?.focus({ preventScroll: true });
        }
    }, [state]);
    return {
        ref,
        onFocus: () => void (held.current = true),
        onBlur: (e: FocusEvent) => {
            // Without a next one, the focused button went away.
            if (e.relatedTarget) held.current = false;
        },
    };
}

/** One fact about the index. */
const Fact = ({ name, value }: { name: string; value: string }) => (
    <div className="flex justify-between gap-4">
        <dt className="text-soft">{name}</dt>
        <dd className="text-right font-medium">{value}</dd>
    </div>
);

/** The numbers, as far as they are known. */
const Facts = ({ of: { count, since, locked, bytes } }: { of: Coverage }) => (
    <dl className="space-y-1">
        <Fact name="Messages search can find" value={whole.format(count)} />
        {since !== undefined && <Fact name="Oldest one" value={dateName(since)} />}
        <Fact name="Messages that can't be read yet" value={whole.format(locked)} />
        {bytes !== undefined && <Fact name="Space used" value={`About ${fileSize(bytes)}`} />}
    </dl>
);

/** How far reading has come, with a way to stop it. */
const Reading = ({ done, total, onStop }: { done: number; total: number; onStop: () => void }) => (
    <div className="mt-3">
        <progress aria-label="Reading messages" className="pick-progress" value={done} max={total} />
        <button type="button" data-next className="side-btn mt-2" onClick={onStop}>
            Stop
        </button>
    </div>
);

/** Asks before the index is deleted. */
const SureToClear = ({ busy, onClear, onCancel }: { busy: boolean; onClear: () => void; onCancel: () => void }) => (
    <div className="mt-3" role="group" aria-label="Clear the search index">
        <p>
            This empties search and Activity in this browser. New messages won't appear in either until you rebuild the
            index, which starts with recent messages only. Your chats, drafts, unsent messages and encryption keys stay.
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" disabled={busy} className="side-btn text-danger" onClick={onClear}>
                <Label busy={busy} now="Clearing">
                    Clear the index
                </Label>
            </button>
            <button type="button" data-next className="side-btn" onClick={onCancel}>
                Cancel
            </button>
        </div>
    </div>
);

/** What the index is doing, which decides the buttons that are here. */
function stateOf(now: Coverage | undefined): string {
    if (now?.progress) return "reading";
    return now?.cleared ? "cleared" : "full";
}

/**
 * Shows what search covers in this browser, and rebuilds or clears its index. What state the index is in stands above it,
 * in the line about search.
 */
export function SearchSetting() {
    const { searchCare } = useSource();
    const live = useSnapshot().status.kind === "live";
    const task = useTask();
    const { now, error, ask } = useCoverage(task.busy);
    const [asking, setAsking] = useState(false);
    const act = (work: () => Promise<void>) => task.run(() => work().finally(ask));
    const clear = async () => {
        await searchCare.clear();
        await ask();
        setAsking(false);
    };
    const focus = useKeptFocus(asking ? "asking" : stateOf(now));
    const problem = task.error || (now ? "" : error);
    return (
        <div role="group" aria-label="Search index" {...focus}>
            {now ? (
                <Facts of={now} />
            ) : (
                !error && (
                    // About as high as what comes, so that the lines below stay where they are.
                    <div className="min-h-44">
                        <Waiting>Counting messages</Waiting>
                    </div>
                )
            )}
            {now?.progress && <Reading {...now.progress} onStop={() => act(() => searchCare.stop())} />}
            {problem && (
                <p role="alert" className={task.error ? "mt-2 text-danger" : "text-soft"}>
                    {problem}
                </p>
            )}
            {asking ? (
                <SureToClear busy={task.busy} onClear={() => act(clear)} onCancel={() => setAsking(false)} />
            ) : (
                now &&
                !now.progress && (
                    <>
                        {!now.cleared && !now.unfinished && (
                            <p className="mt-2 text-soft">
                                Rebuild the index if search or Activity misses messages. Until that is done, both may
                                miss more.
                            </p>
                        )}
                        <div className="mt-2 flex flex-wrap gap-2">
                            <button
                                type="button"
                                data-next
                                disabled={!live}
                                title={live ? undefined : "Needs a connection"}
                                className="side-btn"
                                onClick={() => act(() => searchCare.rebuild())}
                            >
                                {now.unfinished ? "Continue the rebuild" : "Rebuild index"}
                            </button>
                            {!now.cleared && (
                                <button type="button" className="side-btn" onClick={() => setAsking(true)}>
                                    Clear index
                                </button>
                            )}
                        </div>
                    </>
                )
            )}
        </div>
    );
}
