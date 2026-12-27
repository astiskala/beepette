/** @file What was typed into the message search, read as words and filters, with suggestions for the rest. */

import { useMemo, useState } from "react";
import type { Conversation, Directory } from "../domain/inbox.ts";
import { readQuery, suggest, type Place, type Suggested } from "../domain/query.ts";
import type { SearchFilter } from "../domain/searchFilter.ts";
import { accountName, useInbox } from "./data.ts";
import { namesIn } from "./searchParts.ts";

/** The networks, and the accounts on those that have several, by the names that the person knows them by. */
function placesIn(dir: Directory): Place[] {
    const accounts = [...dir.accounts.values()];
    return [
        ...[...dir.networks.values()].map((n): Place => ({ part: "network", id: n.id, names: [n.name] })),
        ...accounts
            .filter((a) => accounts.some((x) => x !== a && x.networkId === a.networkId))
            .map((a): Place => ({ part: "account", id: a.id, names: [accountName(a.id, dir), a.label] })),
    ];
}

/** Reads what was typed. `scope` is the chats that are searched, whose people it suggests. */
export function useTyped(
    query: string,
    cursor: number,
    scope: Conversation[],
): { words: string; typed: SearchFilter; places: Place[]; suggested: Suggested } {
    const { dir } = useInbox();
    const [now] = useState(() => Date.now());
    const places = useMemo(() => placesIn(dir), [dir]);
    const names = useMemo(() => namesIn(scope), [scope]);
    const read = useMemo(() => readQuery(query, places), [query, places]);
    const suggested = useMemo(
        () => suggest(query, cursor, { places, names, now }),
        [query, cursor, places, names, now],
    );
    return { ...read, places, suggested };
}
