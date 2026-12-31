import { useEffect, useLayoutEffect, useRef } from "react";
import type { Entry } from "../domain/findable.ts";
import type { Conversation } from "../domain/inbox.ts";
import type { Suggestion } from "../domain/query.ts";
import { SearchHit } from "./SearchHit.tsx";
import { rowId } from "./useTarget.ts";

/**
 * What the arrow keys move through below the search box: suggestions first, then the messages that were found. The
 * first message is number 0, and the suggestions count backwards from it.
 */
export function SearchList({
    hints,
    hits,
    active,
    query,
    scoped,
    busy,
    onPoint,
    onChoose,
}: {
    hints: Suggestion[];
    hits: { hit: Entry; c: Conversation }[];
    active: number | undefined;
    /** The words to mark in the results. */
    query: string;
    /** Only one chat was searched. */
    scoped: boolean;
    busy: boolean;
    onPoint: (n: number) => void;
    onChoose: (n: number) => void;
}) {
    const list = useRef<HTMLDivElement>(null);
    /** How high the last results were. While others are on their way, the window keeps that height. */
    const height = useRef(0);
    useLayoutEffect(() => {
        const el = list.current;
        if (!el) return;
        const holds = busy && !hints.length;
        el.style.display = holds && height.current ? "block" : "";
        el.style.minHeight = holds ? `${height.current}px` : "";
        if (!holds) height.current = el.offsetHeight;
    }, [busy, hints, hits]);
    const picked = active === undefined ? undefined : hits[active]?.hit;
    // By name and not by number, so that the list stays where it is when others come and go.
    const chosen = picked ? rowId(picked) : active;
    useEffect(() => {
        if (chosen !== undefined) {
            list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
        }
    }, [chosen]);
    const option = (n: number) => ({
        id: `hit-${n}`,
        role: "option",
        "aria-selected": n === active,
        onMouseMove: () => onPoint(n),
        onClick: () => onChoose(n),
    });
    return (
        // Focus stays in the text box, which names the active option.
        <div
            ref={list}
            id="hits"
            role="listbox"
            aria-busy={busy}
            aria-label="Results"
            className="max-h-[52vh] overflow-y-auto p-1.5 empty:hidden"
        >
            {hints.map((hint, i) => (
                <div
                    key={hint.text}
                    {...option(i - hints.length)}
                    className="pick flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 aria-selected:bg-tint touch:py-2.5"
                >
                    <span className="max-w-[70%] shrink-0 truncate rounded-md border border-line bg-panel px-1.5 py-0.5 text-sm font-medium in-aria-selected:border-transparent in-aria-selected:bg-page">
                        {hint.text}
                    </span>
                    <span className="min-w-0 truncate text-sm text-soft">{hint.says}</span>
                </div>
            ))}
            {hits.map(({ hit, c }, n) => (
                <div
                    key={rowId(hit)}
                    {...option(n)}
                    className="pick flex items-center gap-3.5 rounded-lg px-2.5 py-2 aria-selected:bg-tint"
                >
                    <SearchHit scoped={scoped} hit={hit} c={c} query={query} />
                </div>
            ))}
        </div>
    );
}
