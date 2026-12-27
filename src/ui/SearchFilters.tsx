/** @file The controls that narrow a message search, and the filters that are on. */

import { Bookmark, SlidersHorizontal, X } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import type { Conversation } from "../domain/inbox.ts";
import type { SearchFilter } from "../domain/searchFilter.ts";
import { fold } from "../domain/text.ts";
import { accountName, useInbox } from "./data.ts";
import { WHO } from "./filters.ts";
import { KINDS, namesIn, only, partsOf } from "./searchParts.ts";

const BY = [
    { id: "me", label: "Me" },
    { id: "others", label: "Others" },
] as const;
/** How many names to suggest. */
const NAMES = 20;

/** The parts that are on, each with a way to take it off. */
export function ActiveFilters({ filter, onChange }: { filter: SearchFilter; onChange: (f: SearchFilter) => void }) {
    const parts = partsOf(filter, useInbox());
    if (!parts.length) return null;
    return (
        <div role="group" aria-label="Active filters" className="flex flex-wrap items-center gap-1.5 px-4 pt-2.5">
            {parts.map((p) => (
                <button
                    key={p.id}
                    type="button"
                    aria-label={`Remove filter: ${p.name}`}
                    onClick={() => onChange(p.without)}
                    className="flex max-w-full min-h-7 items-center gap-1 rounded-full bg-tint py-0.5 pr-1.5 pl-2.5 text-xs font-medium hover:bg-hover touch:min-h-10 touch:px-3.5"
                >
                    <span className="truncate">{p.name}</span>
                    <X size={13} className="shrink-0 text-soft" />
                </button>
            ))}
            <ClearAll onClick={() => onChange({})} />
        </div>
    );
}

/** Takes every filter off. */
function ClearAll({ onClick }: { onClick: () => void }) {
    return (
        <button
            type="button"
            onClick={onClick}
            className="min-h-7 rounded-md px-2 text-xs font-medium hover:bg-hover touch:min-h-10"
        >
            Clear all
        </button>
    );
}

const field =
    "mt-1 block h-8 w-full min-w-0 rounded-lg border border-edge bg-page px-2 text-sm font-normal text-ink touch:h-10";

const toggle =
    "flex min-h-8 items-center gap-1.5 rounded-lg border border-edge bg-page px-2.5 text-sm hover:border-soft aria-pressed:border-accent aria-pressed:bg-tint touch:min-h-10";

/** The name of a control above it. */
function Named({ label, children }: { label: string; children: ReactNode }) {
    return (
        <label className="min-w-0 text-xs font-medium text-soft">
            {label}
            {children}
        </label>
    );
}

/** Networks, and below those with several accounts each account. */
function Places({ filter, change }: { filter: SearchFilter; change: Change }) {
    const { dir, networks } = useInbox();
    const accounts = [...dir.accounts.values()];
    return (
        <Named label="Network">
            <select
                className={field}
                value={filter.account ? `a ${filter.account}` : filter.network ? `n ${filter.network}` : ""}
                onChange={({ target: { value } }) => {
                    const id = value.slice(2);
                    change({
                        network: value.startsWith("n") ? id : undefined,
                        account: value.startsWith("a") ? id : undefined,
                    });
                }}
            >
                <option value="">Any network</option>
                {networks.flatMap((n) => {
                    const own = accounts.filter((a) => a.networkId === n.id);
                    return [
                        <option key={n.id} value={`n ${n.id}`}>
                            {n.name}
                        </option>,
                        ...(own.length > 1 ? own : []).map((a) => (
                            <option key={`a ${a.id}`} value={`a ${a.id}`}>
                                {accountName(a.id, dir)}
                            </option>
                        )),
                    ];
                })}
            </select>
        </Named>
    );
}

/** Suggests names of people who are in the chats that are searched. Any part of a name works too. */
function Sender({ filter, scope, change }: { filter: SearchFilter; scope: Conversation[]; change: Change }) {
    const names = useMemo(() => namesIn(scope), [scope]);
    const typed = fold(filter.sender ?? "").trim();
    const fitting = typed ? names.filter((n) => fold(n).includes(typed)).slice(0, NAMES) : names.slice(0, NAMES);
    return (
        <>
            <Named label="Name of sender">
                <input
                    className={field}
                    list="senders"
                    autoComplete="off"
                    placeholder="Any name"
                    value={filter.sender ?? ""}
                    onChange={(e) =>
                        change({
                            sender: e.target.value,
                            ...(filter.by === "me" && e.target.value ? { by: undefined } : {}),
                        })
                    }
                />
            </Named>
            <datalist id="senders">
                {fitting.map((n) => (
                    <option key={n} value={n} />
                ))}
            </datalist>
        </>
    );
}

/** Changes some parts of the filter. Undefined or empty takes a part off. */
type Change = (f: { [K in keyof SearchFilter]?: SearchFilter[K] | undefined }) => void;

/** The controls to narrow a search. `here` is the chat when only that is searched. */
export function FilterControls({
    filter,
    here,
    onChange,
}: {
    filter: SearchFilter;
    here: Conversation | undefined;
    onChange: (f: SearchFilter) => void;
}) {
    const { all } = useInbox();
    const change: Change = (f) => onChange(only({ ...filter, ...f }));
    const { kinds = [] } = filter;
    const scope = useMemo(() => (here ? [here] : all), [here, all]);
    return (
        <fieldset id="search-filters" className="border-b border-line bg-panel px-4 pt-2 pb-3">
            <legend className="sr-only">Filters</legend>
            <div className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-3">
                <Places filter={filter} change={change} />
                {!here && (
                    <Named label="Chats">
                        <select
                            className={field}
                            value={filter.who ?? ""}
                            onChange={({ target: { value } }) =>
                                change({ who: value === "direct" || value === "groups" ? value : undefined })
                            }
                        >
                            {WHO.map((x) => (
                                <option key={x.id} value={x.id}>
                                    {x.label}
                                </option>
                            ))}
                        </select>
                    </Named>
                )}
                <Named label="Sent by">
                    <select
                        className={field}
                        value={filter.by ?? ""}
                        onChange={(e) => {
                            const by = BY.find((x) => x.id === e.target.value)?.id;
                            change({ by, ...(by === "me" ? { sender: undefined } : {}) });
                        }}
                    >
                        <option value="">Anyone</option>
                        {BY.map((x) => (
                            <option key={x.id} value={x.id}>
                                {x.label}
                            </option>
                        ))}
                    </select>
                </Named>
                <Sender filter={filter} scope={scope} change={change} />
                <Named label="Since">
                    <input
                        type="date"
                        className={field}
                        max={filter.to}
                        value={filter.from ?? ""}
                        onChange={(e) => change({ from: e.target.value })}
                    />
                </Named>
                <Named label="Until">
                    <input
                        type="date"
                        className={field}
                        min={filter.from}
                        value={filter.to ?? ""}
                        onChange={(e) => change({ to: e.target.value })}
                    />
                </Named>
            </div>
            <button
                type="button"
                aria-pressed={!!filter.bookmarked}
                onClick={() => change({ bookmarked: filter.bookmarked ? undefined : true })}
                className={`mt-3 ${toggle}`}
            >
                <Bookmark size={14} className="shrink-0" />
                Bookmarked
            </button>
            <div role="group" aria-label="With any of these" className="mt-1.5 flex flex-wrap gap-1.5">
                {KINDS.map(({ id, label, icon: Icon }) => (
                    <button
                        key={id}
                        type="button"
                        aria-pressed={kinds.includes(id)}
                        onClick={() => {
                            const next = kinds.includes(id) ? kinds.filter((k) => k !== id) : [...kinds, id];
                            change({ kinds: next.length ? next : undefined });
                        }}
                        className={toggle}
                    >
                        <Icon size={14} className="shrink-0" />
                        {label}
                    </button>
                ))}
                {Object.keys(filter).length > 0 && <ClearAll onClick={() => onChange({})} />}
            </div>
        </fieldset>
    );
}

/** Shows and hides the controls, and says how many filters are on. */
export function FilterButton({ count, open, onClick }: { count: number; open: boolean; onClick: () => void }) {
    return (
        <button
            type="button"
            className="icon-btn relative"
            aria-label={count ? `Filters, ${count} active` : "Filters"}
            aria-expanded={open}
            aria-controls="search-filters"
            title="Filters"
            onClick={onClick}
        >
            <SlidersHorizontal size={17} />
            {count > 0 && <span className="absolute top-1 right-1 size-2 rounded-full bg-accent" />}
        </button>
    );
}
