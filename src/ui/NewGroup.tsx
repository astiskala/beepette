import { useEffect, useRef, useState } from "react";
import { groupProblem, type GroupLimits, type Reachable } from "../domain/newChats.ts";
import { fold } from "../domain/text.ts";
import type { MadeGroup, Starter } from "../source/source.ts";
import { openDirect } from "./actions.ts";
import { Face, Waiting } from "./bits.tsx";
import { Confirm } from "./Confirm.tsx";
import { accountName, useInbox, useSource } from "./data.ts";
import { Lookups } from "./Lookup.tsx";
import { say } from "./notice.ts";
import { useUi } from "./state.ts";
import type { Reach } from "./useReach.ts";

/** How many people are listed at once. */
const MOST = 100;
/** What to do when it isn't known whether the group was made. */
const UNKNOWN = "The group may already exist. Check the network's app before you try again.";

/** Says who couldn't be added, if anyone. */
const leftOut = (missing: string[]): string => (missing.length ? ` Not added: ${missing.join(", ")}.` : "");

/** Why there is no group, or none that is known of. */
const whyNot = (made: Exclude<MadeGroup, { kind: "made" }>): string =>
    made.kind === "refused" ? made.reason : UNKNOWN;

/** Makes the group once, and says what became of it. */
function useCreate(starter: Starter, onClose: () => void) {
    const source = useSource();
    const { all } = useInbox();
    const [unknown, setUnknown] = useState(false);
    const here = useRef(true);
    useEffect(() => {
        here.current = true;
        return () => {
            here.current = false;
        };
    }, []);
    const create = async (name: string, people: Reachable[]) => {
        const { selected } = useUi.getState();
        const made = await starter.create(name, people);
        if (made.kind !== "made") {
            const reason = whyNot(made);
            if (!here.current) say(made.kind === "refused" ? `Couldn't create the group. ${reason}` : reason);
            if (made.kind === "unknown") setUnknown(true);
            throw new Error(reason);
        }
        const stayed = here.current && useUi.getState().selected === selected;
        if (here.current) onClose();
        if (stayed && made.shown) openDirect(source, all, made.chatId);
        if (!made.shown) say(`The group was created, and shows here soon.${leftOut(made.missing)}`);
        else if (!stayed || made.missing.length) say(`The group is ready.${leftOut(made.missing)}`);
    };
    return { create, unknown };
}

/** The people to pick from. Those who were looked up come first, then the ones the account knows. */
function People({
    options,
    picked,
    disabled,
    onToggle,
}: {
    options: Reachable[];
    picked: Reachable[];
    disabled: boolean;
    onToggle: (p: Reachable) => void;
}) {
    return (
        <div role="group" aria-label="People">
            {options.slice(0, MOST).map((p) => (
                <label key={p.id} className="flex min-h-11 items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-hover">
                    <input
                        type="checkbox"
                        className="size-4 shrink-0 accent-accent"
                        disabled={disabled}
                        checked={picked.some((x) => x.id === p.id)}
                        onChange={() => onToggle(p)}
                    />
                    <Face name={p.name} picture={p.picture} size={28} />
                    <span className="min-w-0">
                        <span className="block truncate">{p.name}</span>
                        {p.detail && <span className="block text-xs wrap-anywhere text-soft">{p.detail}</span>}
                    </span>
                </label>
            ))}
            {options.length > MOST && <p className="p-2 text-soft">Type a name to see the others.</p>}
        </div>
    );
}

/** The name and the people of a new group on one account. */
function Invite({
    reach: { starter, people, partial, loading },
    limits,
    accounts,
    onClose,
}: {
    reach: Reach;
    limits: GroupLimits;
    /** Lets the person take another account, if they have several. */
    accounts: (disabled: boolean) => React.ReactNode;
    onClose: () => void;
}) {
    const { dir } = useInbox();
    const { create, unknown } = useCreate(starter, onClose);
    const [name, setName] = useState("");
    const [query, setQuery] = useState("");
    const [picked, setPicked] = useState<Reachable[]>([]);
    const [found, setFound] = useState<Reachable[]>([]);
    const [busy, setBusy] = useState(false);
    const locked = busy || unknown;
    const problem = groupProblem(limits, name, picked.length);
    const known = [...new Map([...found, ...people].map((p) => [p.id, p])).values()];
    const q = fold(query.trim());
    const options = known.filter((p) => fold(`${p.name} ${p.detail ?? ""}`).includes(q));
    const toggle = (p: Reachable) =>
        setPicked(picked.some((x) => x.id === p.id) ? picked.filter((x) => x.id !== p.id) : [...picked, p]);
    const place = accountName(starter.accountId, dir);
    return (
        <Confirm
            label="New group"
            title="New group"
            action="Create group"
            danger={false}
            tall
            disabled={locked || problem !== undefined}
            onClose={onClose}
            onConfirm={async () => {
                setBusy(true);
                await create(name, picked).finally(() => setBusy(false));
            }}
        >
            <p className="mt-1 text-sm text-soft">Everyone you add on {place} may be notified.</p>
            {accounts(locked)}
            {limits.name && (
                <input
                    className="field mt-3 shrink-0"
                    disabled={locked}
                    aria-label="Group name"
                    placeholder={limits.name.required ? "Group name" : "Group name (optional)"}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                />
            )}
            <input
                data-first
                type="search"
                disabled={locked}
                className="field mt-2 shrink-0"
                aria-label="Find people"
                placeholder="Find people"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
            />
            <div className="mt-2 min-h-24 flex-1 overflow-y-auto text-sm">
                <People options={options} picked={picked} disabled={locked} onToggle={toggle} />
                {options.length === 0 && (
                    <p role="status" className="p-2 text-center text-soft">
                        {loading ? <Waiting>Loading people</Waiting> : "Nobody with that name."}
                    </p>
                )}
                {!locked && (
                    <Lookups
                        starters={[starter]}
                        typed={query}
                        onPick={(_, p) => {
                            setFound([p, ...found]);
                            if (!picked.some((x) => x.id === p.id)) setPicked([...picked, p]);
                            setQuery("");
                        }}
                    />
                )}
            </div>
            {partial && <p className="mt-2 text-xs text-soft">Couldn&apos;t load your contacts on {place}.</p>}
            {picked.length > 0 && (
                <p className="mt-2 max-h-20 shrink-0 overflow-y-auto text-sm wrap-anywhere">
                    Chosen: {picked.map((p) => p.name).join(", ")}
                </p>
            )}
            <p role="status" className="mt-2 text-sm text-soft empty:hidden">
                {busy && "Creating the group"}
                {!busy && !unknown && problem}
            </p>
        </Confirm>
    );
}

/** Makes a group. The account comes first, so that every person and lookup stays on its network. */
export function NewGroup({ reach, onClose }: { reach: Reach[]; onClose: () => void }) {
    const { dir } = useInbox();
    const [accountId, setAccountId] = useState(reach[0]?.starter.accountId);
    const chosen = reach.find((r) => r.starter.accountId === accountId);
    if (!chosen?.starter.group) return null;
    return (
        <Invite
            // Nobody who was picked on one account may end up in a group on another.
            key={accountId}
            reach={chosen}
            limits={chosen.starter.group}
            onClose={onClose}
            accounts={(disabled) =>
                reach.length > 1 && (
                    <label className="mt-3 flex items-center justify-between gap-3 text-sm font-medium">
                        Account
                        <select
                            className="choice"
                            disabled={disabled}
                            value={accountId}
                            onChange={(e) => setAccountId(e.target.value)}
                        >
                            {reach.map(({ starter }) => (
                                <option key={starter.accountId} value={starter.accountId}>
                                    {accountName(starter.accountId, dir)}
                                </option>
                            ))}
                        </select>
                    </label>
                )
            }
        />
    );
}
