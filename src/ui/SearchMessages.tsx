import { Search, X, CircleX } from "lucide-react";
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { adjusted, combined, completed } from "../domain/query.ts";
import { chatsToSearch, narrowOf, type SearchFilter } from "../domain/searchFilter.ts";
import type { Found } from "../source/source.ts";
import { arrowStep } from "./arrows.ts";
import { openAt } from "./actions.ts";
import { Spinner } from "./bits.tsx";
import { useInbox, useSource } from "./data.ts";
import { dayName } from "./format.ts";
import { Modal } from "./Modal.tsx";
import { ActiveFilters, FilterButton, FilterControls } from "./SearchFilters.tsx";
import { only, partsOf } from "./searchParts.ts";
import { SearchList } from "./SearchList.tsx";
import { useUi } from "./state.ts";
import { useChoice } from "./useChoice.ts";
import { useIndexed } from "./useIndexed.ts";
import { useTyped } from "./useTyped.ts";
import { ReadMore } from "./ReadMore.tsx";
import { useTask } from "./useTask.ts";
import { rowId } from "./useTarget.ts";

/** How long a pause in typing has to be before a search starts, in milliseconds. */
const PAUSE = 80;
const whole = new Intl.NumberFormat();

/** The ids in a list that is kept as text, so that it only counts as new when it differs. */
const idsIn = (list: string | undefined) => (list === "" ? [] : list?.split("\n"));

/** What came of a search: the messages, or why it failed. */
type Answer = { found: Found; error?: undefined } | { error: string; found?: undefined };

/** The messages that were found. */
const entriesIn = ({ hits }: Found) => hits;

/**
 * Searches the messages, and keeps the results up to date. Undefined until there is an answer for these words, this
 * filter and, if only one is searched, this chat.
 */
function useAnswer(
    query: string,
    { chatIds, filter, scope }: { chatIds: string | undefined; filter: SearchFilter; scope: string | undefined },
): Answer | undefined {
    const source = useSource();
    const ask = useCallback(
        () => source.search(query, idsIn(chatIds), narrowOf(filter)),
        [source, query, chatIds, filter],
    );
    const about = JSON.stringify([query, filter, scope]);
    const { answer, error, lasts } = useIndexed({ ask, about, entriesIn, failed: "Search failed.", pause: PAUSE });
    if (error !== undefined) return { error };
    return answer && { found: { ...answer, hits: answer.hits.filter(lasts) } };
}

/** Says how many messages couldn't be searched because they are still locked. */
const exceptText = (locked = 0): string =>
    locked ? `, except ${whole.format(locked)} ${locked === 1 ? "message" : "messages"} that can't be read yet` : "";

/** Says how far back a search went, so nobody takes missing results for an answer. */
function reachText({ count, since, whole: all, locked, cleared }: Found, here: boolean): string {
    if (cleared) return "The search index of this browser was cleared, so there is nothing to search.";
    if (all) return `Covers ${here ? "this whole chat" : "the whole of these chats"}${exceptText(locked)}.`;
    if (here && since !== undefined) {
        return `Covers this chat back to ${dayName(since).replace(/^[TY]/, (c) => c.toLowerCase())}${exceptText(locked)}.`;
    }
    const messages = `${whole.format(count)} ${count === 1 ? "message" : "messages"}`;
    return `Covers ${messages} this browser has read${exceptText(locked)}. Older ones may be missing.`;
}

/** What was searched for. */
interface Asked {
    query: string;
    /** A filter is on. */
    filtered: boolean;
    /** Only one chat was searched. */
    here: boolean;
    /** The filter leaves no chat to search. */
    chatless: boolean;
}

/** What stands in the place of the results of a search that found nothing. */
function nothingIn(
    answer: Answer | undefined,
    { query, filtered, chatless }: Asked,
    count: number,
): string | undefined {
    if (!answer?.found || count || answer.found.cleared || (!query.trim() && !filtered)) return undefined;
    return chatless || filtered ? "No message fits" : "No message with those words";
}

/** The line under the results: how many there are, and what was searched. */
function searchStatus(answer: Answer | undefined, { query, filtered, here, chatless }: Asked, count: number): string {
    if (!answer) return "Searching";
    if (!answer.found) return answer.error;
    const reach = reachText(answer.found, here);
    if (answer.found.cleared || (!query.trim() && !filtered)) return reach;
    if (!count) return chatless ? "" : reach;
    if (answer.found.more) return `Showing the newest ${count}. ${reach}`;
    return `${count} ${count === 1 ? "result" : "results"}. ${reach}`;
}

/** What came of the search, under the results or in their place, and how far it reached. */
function Outcome({
    answer,
    about,
    count,
    hinted,
    error,
    children,
}: {
    answer: Answer | undefined;
    about: Asked;
    count: number;
    /** Suggestions stand where the results would be. */
    hinted: boolean;
    /** Why reading further back failed. Empty if it did not. */
    error: string;
    children: ReactNode;
}) {
    const nothing = nothingIn(answer, about, count);
    /** There is room for it in the place of the results. */
    const bare = !!nothing && !hinted;
    return (
        <>
            {bare && (
                <p aria-hidden className="px-4 pt-6 pb-8 text-center text-sm text-soft">
                    {nothing}
                </p>
            )}
            <div
                className={`flex min-h-11 flex-wrap items-center gap-x-3 border-t border-line px-4 py-1.5 text-xs text-soft ${bare && about.chatless ? "sr-only" : ""}`}
            >
                {!answer && !error && <Spinner size={13} />}
                <p className="min-w-48 flex-1" role="status">
                    {/* Where it stands above in larger letters, it is only read out here. */}
                    {nothing && !error && <span className={bare ? "sr-only" : undefined}>{nothing}. </span>}
                    {error || searchStatus(answer, about, count)}
                </p>
                {children}
            </div>
        </>
    );
}

/** The dialog to search the words of messages, in one chat or in all of them. */
export function SearchMessages({ onClose }: { onClose: () => void }) {
    const source = useSource();
    const inbox = useInbox();
    const { all, byId, dir } = inbox;
    const start = useUi((s) => s.search);
    const selected = useUi((s) => s.selected);
    const current = byId.get(start.chat ?? selected ?? "");
    const [query, setQuery] = useState(start.query);
    const [here, setHere] = useState(start.here);
    const [cursor, setCursor] = useState(start.query.length);
    /** What the controls were set to. What was typed goes on top. */
    const [set, setSet] = useState<SearchFilter>(start.filter ?? {});
    const [choosing, setChoosing] = useState(false);
    /** The chats that hold nothing older. */
    const [finished, setFinished] = useState<string>();
    const { busy, error, run } = useTask();
    const input = useRef<HTMLInputElement>(null);
    const scope = here ? current : undefined;
    const searched = useMemo(() => (scope ? [scope] : all), [scope, all]);
    const { words, typed, places, suggested } = useTyped(query, cursor, searched);
    const filter = useMemo(() => combined(set, typed), [set, typed]);
    const scoped = !!scope;
    // Within one chat it doesn't matter which kind it is.
    const { who } = filter;
    const applied = useMemo(() => (scoped ? only({ ...filter, who: undefined }) : filter), [scoped, filter]);
    // In a fixed order, or every new message would make it another search.
    const chatIds = (chatsToSearch(applied, searched, dir) ?? scope?.chats.map((c) => c.id))?.toSorted().join("\n");
    /** The filter leaves no chat to search, so there is nothing to read further back in either. */
    const chatless = chatIds === "";
    const answer = useAnswer(words, { chatIds, filter: applied, scope: scope?.id });
    const filtered = partsOf(applied, inbox).length;
    const refilter = (f: SearchFilter) => {
        const next = adjusted(query, set, scope && who ? { ...f, who } : f, places);
        setQuery(next.query);
        setCursor(next.query.length);
        setSet(next.filter);
        reset();
    };
    const owners = useMemo(() => new Map(all.flatMap((c) => c.chats.map((x) => [x.id, c] as const))), [all]);
    const hits = (answer?.found?.hits ?? []).flatMap((hit) => {
        const c = owners.get(hit.chatId);
        return c ? [{ hit, c }] : [];
    });
    // Below an empty box they are the help. With a filter on, the results belong there.
    const hints = !query.trim() && filtered ? [] : suggested.list;
    const { active, point, reset, step } = useChoice(
        hints.length,
        hits.map(({ hit }) => rowId(hit)),
        // Whoever typed a whole search wants its first result.
        suggested.unfinished ? -hints.length : 0,
        start.at,
    );

    const write = (text: string, to = text.length) => {
        setQuery(text);
        setCursor(to);
        reset();
    };
    /** Where the cursor goes with the text that is about to be shown. Any later, and it would jump while they type on. */
    const jump = useRef<number>(undefined);
    useLayoutEffect(() => {
        if (jump.current !== undefined) input.current?.setSelectionRange(jump.current, jump.current);
        jump.current = undefined;
    }, [query]);
    const complete = (n: number) => {
        const hint = hints[n];
        if (!hint) return;
        const next = completed(query, suggested, hint);
        write(next.query, next.cursor);
        input.current?.focus();
        jump.current = next.cursor;
    };

    const go = (n: number) => {
        const chosen = hits[n];
        if (!chosen) return;
        onClose();
        openAt(chosen.c, { chatId: chosen.hit.chatId, id: chosen.hit.id });
        // Afterwards, so that they belong to where the search led and not to where it began.
        useUi.setState({
            results: { query, here: scoped, filter: set, convo: chosen.c.id, at: { id: rowId(chosen.hit), index: n } },
        });
    };
    const choose = (n: number | undefined) => {
        if (n !== undefined) (n < 0 ? complete : go)(n < 0 ? n + hints.length : n);
    };
    const further = async () => {
        if (!(await source.searchFurther(idsIn(chatIds)))) setFinished(chatIds ?? "all");
    };
    const found = answer?.found;
    return (
        <Modal label="Search messages" onClose={onClose} className="mt-[10vh] w-[min(40rem,calc(100vw-2rem))]">
            <div className="search-bar">
                <Search size={17} className="shrink-0 text-soft" />
                <input
                    ref={input}
                    autoFocus
                    role="combobox"
                    aria-expanded
                    aria-controls="hits"
                    aria-activedescendant={active === undefined ? undefined : `hit-${active}`}
                    aria-label="Search messages"
                    value={query}
                    placeholder="Search messages"
                    className="min-w-0 flex-1 bg-transparent py-3 text-[15px] outline-none placeholder:text-soft"
                    onChange={(e) => write(e.target.value, e.target.selectionStart ?? undefined)}
                    onSelect={(e) => setCursor(e.currentTarget.selectionStart ?? 0)}
                    onKeyDown={(e) => {
                        if (e.nativeEvent.isComposing) return;
                        const by = arrowStep(e.key);
                        if (by && step(by)) e.preventDefault();
                        else if (e.key === "Enter") {
                            e.preventDefault();
                            choose(active);
                        }
                    }}
                />
                {query && (
                    <button
                        type="button"
                        className="icon-btn"
                        aria-label="Clear search"
                        title="Clear search"
                        onClick={() => {
                            write("");
                            input.current?.focus();
                        }}
                    >
                        <CircleX size={16} />
                    </button>
                )}
                <FilterButton count={filtered} open={choosing} onClick={() => setChoosing(!choosing)} />
                <button
                    type="button"
                    className="icon-btn"
                    aria-label="Close search"
                    title="Close search (Esc)"
                    onClick={onClose}
                >
                    <X size={18} />
                </button>
            </div>
            {choosing ? (
                <FilterControls filter={applied} here={scope} onChange={refilter} />
            ) : (
                <ActiveFilters
                    filter={applied}
                    onChange={(f) => {
                        refilter(f);
                        input.current?.focus();
                    }}
                />
            )}
            {current && (
                <label className="flex items-center gap-2 px-4 pt-2.5 text-sm">
                    <input
                        type="checkbox"
                        checked={here}
                        disabled={busy}
                        onChange={(e) => {
                            setHere(e.target.checked);
                            reset();
                        }}
                        className="size-4 accent-(--accent)"
                    />
                    <span className="truncate">Only in {current.name}</span>
                </label>
            )}
            <SearchList
                hints={hints}
                hits={hits}
                active={active}
                query={words}
                scoped={scoped}
                busy={!answer}
                onPoint={point}
                onChoose={choose}
            />
            <Outcome
                answer={answer}
                about={{ query: words, filtered: filtered > 0, here: scoped, chatless }}
                count={hits.length}
                hinted={hints.length > 0}
                error={error}
            >
                {found && (found.cleared ?? (!chatless && finished !== (chatIds ?? "all"))) && (
                    <ReadMore
                        found={found}
                        task={{ busy, run }}
                        further={further}
                        className="btn -mx-2.5 px-2.5! text-xs! text-ink"
                    />
                )}
            </Outcome>
        </Modal>
    );
}
