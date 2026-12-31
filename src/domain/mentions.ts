/** @file Mentions: who a text names, and whom to suggest while the person types an @. */

import { plainText } from "./rich.ts";
import { fold } from "./text.ts";
import type { Participant, Person, Rich } from "./types.ts";

/** The people a formatted text mentions. */
export const peopleIn = (nodes: Rich[]): Person[] =>
    nodes.flatMap((n) => {
        if (typeof n === "string") return [];
        if (n.tag !== "mention" || !n.person) return peopleIn(n.children);
        return [{ id: n.person, name: plainText(n.children).replace(/^@/, "") }];
    });

/** The start of a name the person is typing after an @, if the cursor is in one. */
export function queryAt(text: string, caret: number): { from: number; query: string } | undefined {
    const m = /(?:^|[\s(])@((?:[^\s@][^@\n]{0,40})?)$/.exec(text.slice(0, caret));
    const query = m?.[1];
    return query === undefined ? undefined : { from: caret - query.length - 1, query };
}

/** People with a word in their name that starts this way. */
export function suggest(all: Participant[], query: string, most: number): Participant[] {
    const q = fold(query);
    return all
        .filter((p) => p.role === "person" && ` ${fold(p.name)}`.includes(` ${q}`))
        .toSorted((a, b) => a.name.localeCompare(b.name))
        .slice(0, most);
}
