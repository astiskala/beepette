/** @file Ways to find someone who isn't listed yet, shared by the dialogs for new chats and new groups. */

import { Search } from "lucide-react";
import { useState } from "react";
import { lacksCountryCode, lookupFor, type Reachable } from "../domain/newChats.ts";
import type { Starter } from "../source/source.ts";
import { Face, Spinner } from "./bits.tsx";
import { accountName, useInbox } from "./data.ts";
import { useTask } from "./useTask.ts";

/** Someone who can be picked, with what tells them apart. */
export function PersonRow({
    person,
    detail,
    onPick,
}: {
    person: Pick<Reachable, "name" | "picture">;
    detail: string;
    onPick: () => void;
}) {
    return (
        <button
            type="button"
            className="pick flex min-h-11 w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-hover"
            onClick={onPick}
        >
            <Face name={person.name} picture={person.picture} size={32} />
            <span className="min-w-0">
                <span className="block truncate">{person.name}</span>
                <span className="block text-xs wrap-anywhere text-soft">{detail}</span>
            </span>
        </button>
    );
}

/** Looks someone up on one network, which learns what was typed. So it waits for the person to ask for it. */
function OneLookup({ starter, typed, onPick }: { starter: Starter; typed: string; onPick: Found }) {
    const { dir } = useInbox();
    const { busy, error, run } = useTask();
    const [found, setFound] = useState<Reachable[]>();
    const place = accountName(starter.accountId, dir);
    return (
        <>
            <button
                type="button"
                className="pick flex min-h-11 w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-hover"
                disabled={busy}
                onClick={() => run(async () => setFound(await starter.find(typed)))}
            >
                <span className="grid size-8 shrink-0 place-items-center">
                    {busy ? <Spinner size={16} /> : <Search size={16} />}
                </span>
                <span className="min-w-0 wrap-anywhere">
                    Look up “{typed}” on {place}
                </span>
            </button>
            <p role="status" className="px-2 text-soft empty:hidden">
                {busy ? "Looking" : error || (found?.length === 0 ? `Nobody found on ${place}.` : "")}
            </p>
            {found?.map((p) => (
                <PersonRow
                    key={p.id}
                    person={p}
                    detail={[place, p.detail].filter(Boolean).join(" · ")}
                    onPick={() => onPick(starter, p)}
                />
            ))}
        </>
    );
}

/** What to do with someone who was found on an account. */
type Found = (starter: Starter, person: Reachable) => void;

/** Offers to look up what was typed on each network that can find people that way. */
export function Lookups({ starters, typed, onPick }: { starters: Starter[]; typed: string; onPick: Found }) {
    const words = typed.trim();
    const able = starters.filter(({ ways = {} }) => {
        const { exact, like } = lookupFor(words, ways);
        return exact !== undefined || like !== undefined;
    });
    const short = starters.some(({ ways = {} }) => lacksCountryCode(words, ways));
    if (!words || (!able.length && !short)) return null;
    return (
        <section aria-label="Look someone up">
            <h3 className="px-2 py-1 text-xs font-medium text-soft">Look someone up</h3>
            {able.map((s) => (
                <OneLookup key={`${s.accountId} ${words}`} starter={s} typed={words} onPick={onPick} />
            ))}
            {short && (
                <p className="px-2 py-1 text-soft">Start the number with + and the country code to look it up.</p>
            )}
        </section>
    );
}
