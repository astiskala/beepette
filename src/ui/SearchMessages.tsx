import { Search, X, CircleX } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Entry, Narrow } from "../domain/findable.ts";
import { adjusted, combined, completed } from "../domain/query.ts";
import { chatsToSearch, narrowOf, type SearchFilter } from "../domain/searchFilter.ts";
import type { Found } from "../source/source.ts";
import { openAt } from "./actions.ts";
import { useInbox, useSource } from "./data.ts";
import { dayName } from "./format.ts";
import { Modal } from "./Modal.tsx";
import { ActiveFilters, FilterButton, FilterControls } from "./SearchFilters.tsx";
import { partsOf } from "./searchParts.ts";
import { SearchList } from "./SearchList.tsx";
import { useUi } from "./state.ts";
import { useChoice } from "./useChoice.ts";
import { useTyped } from "./useTyped.ts";
import { useTask } from "./useTask.ts";
import { rowId } from "./useTarget.ts";
import { wordsOf } from "./notice.ts";

/** How long a pause in typing has to be before a search starts, in milliseconds. */
const PAUSE = 80;
const whole = new Intl.NumberFormat();

/** The ids in a list that is kept as text, so that it only counts as new when it differs. */
const idsIn = (list: string | undefined) => (list === "" ? [] : list?.split("\n"));

/** What came of a search: the messages, or why it failed. */
type Answer = { found: Found; error?: undefined } | { error: string; found?: undefined };

/**
 * Searches the messages. Undefined until there is an answer. It asks again when the words, the chats, the filter or
 * `round` change, and drops an answer that comes too late.
 */
function useAnswer(
    query: string,
    chatIds: string | undefined,
    narrow: Narrow | undefined,
    round: number,
): Answer | undefined {
    const source = useSource();
    const request = useMemo(() => ({ query, chatIds, narrow, round }), [query, chatIds, narrow, round]);
    const [answer, setAnswer] = useState<{ request: typeof request; result: Answer }>();
    useEffect(() => {
        let late = false;
        const timer = setTimeout(() => {
            source.search(query, idsIn(chatIds), narrow).then(
                (found) => !late && setAnswer({ request, result: { found } }),
                (e: unknown) => !late && setAnswer({ request, result: { error: wordsOf(e, "Search failed.") } }),
            );
        }, PAUSE);
        return () => {
            late = true;
            clearTimeout(timer);
        };
    }, [source, query, chatIds, narrow, request]);
    return answer?.request === request ? answer.result : undefined;
}

/**
 * The messages that were found, each with its conversation. Nothing is known of a bookmark that search hasn't read but
 * where it leads, so it is only among them if `plain`: when nothing but bookmarks was asked for.
 */
function useHits(found: Found | undefined, plain: boolean) {
    const { all } = useInbox();
    const owners = useMemo(() => new Map(all.flatMap((c) => c.chats.map((x) => [x.id, c] as const))), [all]);
    const unread = plain ? (found?.marked?.missing ?? []).map((b) => ({ ...b, sender: "", text: "" })) : [];
    const hits: Entry[] = [...(found?.hits ?? []), ...unread];
    if (unread.length) hits.sort((a, b) => b.at - a.at);
    return hits.flatMap((hit) => {
        const c = owners.get(hit.chatId);
        return c ? [{ hit, c }] : [];
    });
}

/** Says how many messages couldn't be searched because they are still locked. */
const exceptText = (locked = 0): string =>
    locked ? `, except ${whole.format(locked)} ${locked === 1 ? "message" : "messages"} that can't be read yet` : "";

/** Says how far back a search went, so nobody takes missing results for an answer. */
function reachText({ count, since, whole: all, locked, cleared }: Found, here: boolean): string {
    if (cleared) return "The search index of this browser was cleared, so there is nothing to search.";
    if (all) return `Covers ${here ? "this whole chat" : "the whole of these chats"}${exceptText(locked)}.`;
    if (here && since !== undefined)
        return `Covers this chat back to ${dayName(since).replace(/^[TY]/, (c) => c.toLowerCase())}${exceptText(locked)}.`;
    const messages = `${whole.format(count)} ${count === 1 ? "message" : "messages"}`;
    return `Covers ${messages} this browser has read${exceptText(locked)}. Older ones may be missing.`;
}

/** Says what a search among the bookmarks found. `count` is how many are shown. */
function markedText({ count: all, missing }: NonNullable<Found["marked"]>, count: number, here: boolean): string {
    if (!all)
        return here
            ? "No bookmarks in this chat."
            : "No bookmarks yet. To add one, open the menu of a message and choose Bookmark.";
    const bookmarks = all === 1 ? "bookmark" : "bookmarks";
    if (count === all) return `${count} ${bookmarks}, kept in this browser only.`;
    const unsure = missing.length
        ? ` ${missing.length} couldn't be searched, because the search index doesn't hold them.`
        : "";
    return `${whole.format(count)} of ${whole.format(all)} ${bookmarks}.${unsure}`;
}

/** The line above the results: how many there are, and what was searched. */
function searchStatus(
    answer: Answer | undefined,
    { query, filtered, here }: { query: string; filtered: boolean; here: boolean },
    count: number,
): string {
    if (!answer) return "Searching…";
    if (!answer.found) return answer.error;
    if (answer.found.marked) return markedText(answer.found.marked, count, here);
    const reach = reachText(answer.found, here);
    if (answer.found.cleared || (!query.trim() && !filtered)) return reach;
    if (!count) return `${filtered ? "No message fits" : "No message with those words"}. ${reach}`;
    if (answer.found.more) return `Showing the newest ${count}. ${reach}`;
    return `${count} ${count === 1 ? "result" : "results"}. ${reach}`;
}

/** The button to search through more: older messages, or any at all after the index was cleared. */
function More({
    found,
    busy,
    run,
    further,
    rebuild,
}: {
    found: Found;
    further: () => Promise<void>;
    rebuild: () => Promise<void>;
} & Pick<ReturnType<typeof useTask>, "busy" | "run">) {
    if (found.whole) return null;
    const label = found.cleared
        ? busy
            ? "Reading messages"
            : "Rebuild the index"
        : busy
          ? "Getting older messages"
          : "Look further back";
    return (
        <button
            type="button"
            disabled={busy}
            onClick={() => run(found.cleared ? rebuild : further)}
            className="rounded-md px-2 py-1 font-medium whitespace-nowrap text-ink hover:bg-hover disabled:opacity-60"
        >
            {label}
        </button>
    );
}

/** The dialog to search the words of messages, in one chat or in all of them. */
export function SearchMessages({ onClose }: { onClose: () => void }) {
    const source = useSource();
    const inbox = useInbox();
    const { all, byId, dir } = inbox;
    const start = useUi((s) => s.search);
    const current = byId.get(useUi((s) => s.selected) ?? "");
    const [query, setQuery] = useState(start.query);
    const [here, setHere] = useState(start.here);
    const [cursor, setCursor] = useState(start.query.length);
    /** What the controls were set to. What was typed goes on top. */
    const [set, setSet] = useState<SearchFilter>(start.filter ?? {});
    const [choosing, setChoosing] = useState(false);
    const [round, setRound] = useState(0);
    /** The chats that hold nothing older. */
    const [finished, setFinished] = useState<string>();
    const { busy, error, run } = useTask();
    const input = useRef<HTMLInputElement>(null);
    const scope = here ? current : undefined;
    const searched = useMemo(() => (scope ? [scope] : all), [scope, all]);
    const { words, typed, places, suggested } = useTyped(query, cursor, searched);
    const filter = useMemo(() => combined(set, typed), [set, typed]);
    // Within one chat it doesn't matter which kind it is.
    const { who, ...rest } = filter;
    const applied = scope ? rest : filter;
    const chatIds = (chatsToSearch(applied, searched, dir) ?? scope?.chats.map((c) => c.id))?.join("\n");
    const narrow = useMemo(() => narrowOf(filter), [filter]);
    const answer = useAnswer(words, chatIds, narrow, round);
    const filtered = partsOf(applied, inbox).length;
    const refilter = (f: SearchFilter) => {
        const next = adjusted(query, set, scope && who ? { ...f, who } : f, places);
        setQuery(next.query);
        setCursor(next.query.length);
        setSet(next.filter);
        reset();
    };
    const hits = useHits(answer?.found, !words.trim() && Object.keys(narrow ?? {}).length === 1);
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
            results: { query, here: !!scope, filter: set, convo: chosen.c.id, at: { id: rowId(chosen.hit), index: n } },
        });
    };
    const choose = (n: number | undefined) => {
        if (n !== undefined) (n < 0 ? complete : go)(n < 0 ? n + hints.length : n);
    };
    const further = async () => {
        if (!(await source.searchFurther(idsIn(chatIds)))) setFinished(chatIds ?? "all");
        setRound((n) => n + 1);
    };
    const rebuild = async () => {
        await source.searchCare.rebuild();
        setRound((n) => n + 1);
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
                        const by = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : undefined;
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
                scoped={!!scope}
                busy={!answer}
                onPoint={point}
                onChoose={choose}
            />
            <div className="flex min-h-11 flex-wrap items-center gap-x-3 border-t border-line px-4 py-1.5 text-xs text-soft">
                <p className="min-w-48 flex-1" role="status">
                    {error ||
                        searchStatus(answer, { query: words, filtered: filtered > 0, here: !!scope }, hits.length)}
                </p>
                {found && finished !== (chatIds ?? "all") && <More {...{ found, busy, run, further, rebuild }} />}
            </div>
        </Modal>
    );
}
