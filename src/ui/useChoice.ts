/** @file Which line below the search box is the chosen one. */

import { useState } from "react";

/** A place in the list. The id finds the same result again when the list has changed. */
interface Choice {
    id?: string;
    index: number;
}

/**
 * Keeps the choice among suggestions and results. The first result is number 0, and the suggestions above it count
 * backwards. `first` is what counts until the person moves. `active` is undefined if there is nothing at that place.
 */
export function useChoice(
    hints: number,
    hits: string[],
    first: number,
    start: Choice | undefined,
): { active: number | undefined; point: (index: number) => void; reset: () => void; step: (by: 1 | -1) => boolean } {
    const [at, setAt] = useState(start);
    const same = at?.id === undefined ? -1 : hits.indexOf(at.id);
    const index = same >= 0 ? same : (at?.index ?? first);
    const near = index < 0 && hints ? Math.max(-hints, index) : Math.max(0, Math.min(index, hits.length - 1));
    const active = near >= 0 && !hits.length ? undefined : near;
    const point = (n: number) => {
        const id = hits[n];
        setAt({ index: n, ...(id === undefined ? {} : { id }) });
    };
    return {
        active,
        point,
        reset: () => setAt(undefined),
        step: (by) => {
            const count = hints + hits.length;
            if (!count) return false;
            const outside = by > 0 ? -1 : count;
            const from = active === undefined ? outside : active + hints;
            point(((from + by + count) % count) - hints);
            return true;
        },
    };
}
