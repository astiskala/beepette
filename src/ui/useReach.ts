/** @file Gathers the accounts where new chats can be started, with everyone they know. */

import { useEffect, useState } from "react";
import type { Reachable } from "../domain/newChats.ts";
import type { Starter } from "../source/source.ts";
import { useSnapshot, useSource } from "./data.ts";

/** How long quick accounts wait for the others, so that their people show together. In milliseconds. */
const TOGETHER = 2000;

/** An account where new chats can be started, and the people it knows. */
export interface Reach {
    starter: Starter;
    people: Reachable[];
    /** The contacts couldn't be read, so only people from chats are among them. */
    partial: boolean;
    /** The account hasn't said yet who it knows. */
    loading: boolean;
    /** Its people came after others were shown, and belong below them so that no row moves under the pointer. */
    late: boolean;
}

/** Asks an account who it knows. */
const peopleOf = (starter: Starter): Promise<Pick<Reach, "people" | "partial">> =>
    starter.people().then(
        ({ people, complete }) => ({ people, partial: !complete }),
        () => ({ people: [], partial: true }),
    );

/**
 * Who new chats can be started with. Undefined until it is known which accounts take them. `shown` says when to list
 * people: once every account has answered, or the quick ones have waited long enough.
 */
export function useReach(): { reach: Reach[] | undefined; shown: boolean } {
    const source = useSource();
    const on = useSnapshot().changes === "on";
    const [reach, setReach] = useState<Reach[]>();
    const [waited, setWaited] = useState(false);
    useEffect(() => {
        if (!on) return;
        let active = true;
        let late = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const begin = (starters: Starter[]) => {
            if (!active) return;
            setReach(starters.map((starter) => ({ starter, people: [], partial: false, loading: true, late: false })));
            timer = setTimeout(() => {
                late = true;
                setWaited(true);
            }, TOGETHER);
            for (const starter of starters) {
                void peopleOf(starter).then((known) => {
                    if (!active) return;
                    const here = { ...known, loading: false, late };
                    setReach((all) => all?.map((r) => (r.starter === starter ? { ...r, ...here } : r)));
                });
            }
        };
        source.starters().then(begin, () => begin([]));
        return () => {
            active = false;
            clearTimeout(timer);
            setWaited(false);
        };
    }, [source, on]);
    if (!on) return { reach: [], shown: true };
    return { reach, shown: reach !== undefined && (waited || reach.every((r) => !r.loading)) };
}
