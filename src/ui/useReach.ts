/** @file Gathers the accounts where new chats can be started, with everyone they know. */

import { useEffect, useState } from "react";
import type { Reachable } from "../domain/newChats.ts";
import type { Source, Starter } from "../source/source.ts";
import { useSnapshot, useSource } from "./data.ts";

/** An account where new chats can be started, and the people it knows. */
export interface Reach {
    starter: Starter;
    people: Reachable[];
    /** The contacts couldn't be read, so only people from chats are among them. */
    partial: boolean;
}

/** Asks every account who it knows. */
async function reachOf(source: Source): Promise<Reach[]> {
    const starters = await source.starters();
    return Promise.all(
        starters.map((starter) =>
            starter.people().then(
                ({ people, complete }) => ({ starter, people, partial: !complete }),
                () => ({ starter, people: [], partial: true }),
            ),
        ),
    );
}

/** Who new chats can be started with. Undefined until every account has answered, so that no row moves meanwhile. */
export function useReach(): Reach[] | undefined {
    const source = useSource();
    const on = useSnapshot().changes === "on";
    const [reach, setReach] = useState<Reach[]>();
    useEffect(() => {
        if (!on) return;
        let active = true;
        const settle = (r: Reach[]) => {
            if (active) setReach(r);
        };
        reachOf(source).then(settle, () => settle([]));
        return () => {
            active = false;
        };
    }, [source, on]);
    return on ? reach : [];
}
