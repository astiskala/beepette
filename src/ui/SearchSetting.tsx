import { useCallback, useEffect, useRef, useState, type FocusEvent } from "react";
import type { Coverage } from "../source/source.ts";
import { useSnapshot, useSource } from "./data.ts";
import { dateName, fileSize } from "./format.ts";
import { wordsOf } from "./notice.ts";
import { useTask } from "./useTask.ts";

/** How long to wait before asking again what the index holds, in milliseconds. */
const EVERY = { busy: 500, idle: 5000 };
const whole = new Intl.NumberFormat();
const quiet = "h-8 touch:h-10 rounded-lg border border-line px-3 font-medium hover:bg-hover disabled:opacity-60";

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
        if (held.current && box && !box.contains(document.activeElement))
            box.querySelector<HTMLElement>("[data-next]")?.focus({ preventScroll: true });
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
        <div className="mt-2 flex items-center justify-between gap-3">
            <p>
                Reading messages: {whole.format(done)} of {whole.format(total)} {total === 1 ? "chat" : "chats"}
            </p>
            <button type="button" data-next className={quiet} onClick={onStop}>
                Stop
            </button>
        </div>
    </div>
);

/** Asks before the index is deleted. */
const SureToClear = ({ busy, onClear, onCancel }: { busy: boolean; onClear: () => void; onCancel: () => void }) => (
    <div className="mt-3" role="group" aria-label="Clear the search index">
        <p>
            Search will find nothing, and new messages won&apos;t be added, until you rebuild the index. A rebuild after
            clearing starts with recent messages only. Your chats, bookmarks, drafts, unsent messages, keys and settings
            stay.
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" disabled={busy} className={`${quiet} text-danger`} onClick={onClear}>
                {busy ? "Clearing" : "Clear the index"}
            </button>
            <button type="button" data-next className={quiet} onClick={onCancel}>
                Cancel
            </button>
        </div>
    </div>
);

/** What to know about the index in the state it is in. */
function noteOn({ cleared, unfinished }: Coverage, live: boolean): string {
    if (unfinished)
        return `A rebuild was interrupted. ${live ? "Continue it here, or it goes on" : "It goes on"} by itself once Beepette connects again. Until then search may find less.`;
    if (cleared)
        return "The index was cleared. Search finds nothing, and new messages aren't added until you rebuild it.";
    return "Rebuilding reads the same messages again, which helps if search misses some. It can take a while, and search may find less until it is done.";
}

/** Shows what search covers in this browser, and rebuilds or clears its index. */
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
    const focus = useKeptFocus(asking ? "asking" : now?.progress ? "reading" : now?.cleared ? "cleared" : "full");
    const problem = task.error || (now ? "" : error);
    return (
        <section className="mt-5 text-sm" aria-label="Search">
            <h3 className="mb-1.5 px-1 text-xs font-semibold text-soft">Search</h3>
            <div {...focus} className="rounded-xl border border-line px-3 py-2.5">
                {now ? <Facts of={now} /> : !error && <p className="text-soft">Counting messages</p>}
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
                            <p className="mt-2 text-soft">{noteOn(now, live)}</p>
                            <div className="mt-2 flex flex-wrap gap-2">
                                <button
                                    type="button"
                                    data-next
                                    disabled={!live}
                                    title={live ? undefined : "Needs a connection"}
                                    className={quiet}
                                    onClick={() => act(() => searchCare.rebuild())}
                                >
                                    {now.unfinished ? "Continue the rebuild" : "Rebuild index"}
                                </button>
                                {!now.cleared && (
                                    <button type="button" className={quiet} onClick={() => setAsking(true)}>
                                        Clear index
                                    </button>
                                )}
                            </div>
                        </>
                    )
                )}
            </div>
        </section>
    );
}
