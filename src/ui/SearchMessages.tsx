import { Search, X, CircleX } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Conversation } from "../domain/inbox.ts";
import { snippet, type Entry } from "../domain/search.ts";
import type { Found } from "../source/source.ts";
import { openAt } from "./actions.ts";
import { ConversationFace } from "./bits.tsx";
import { useInbox, useSource } from "./data.ts";
import { dayName, listTime } from "./format.ts";
import { Modal } from "./Modal.tsx";
import { useUi } from "./state.ts";
import { useTask } from "./useTask.ts";
import { rowId } from "./useTarget.ts";
import { wordsOf } from "./notice.ts";

/** How long a pause in typing has to be before a search starts, in milliseconds. */
const PAUSE = 80;
const whole = new Intl.NumberFormat();

/** What came of a search: the messages, or why it failed. */
type Answer = { found: Found; error?: undefined } | { error: string; found?: undefined };

/**
 * Searches the messages. Undefined until there is an answer. It asks again when the words, the chats or `round` change,
 * and drops an answer that comes too late.
 */
function useAnswer(query: string, chatIds: string | undefined, round: number): Answer | undefined {
    const source = useSource();
    const request = useMemo(() => ({ query, chatIds, round }), [query, chatIds, round]);
    const [answer, setAnswer] = useState<{ request: typeof request; result: Answer }>();
    useEffect(() => {
        let late = false;
        const timer = setTimeout(() => {
            source.search(query, chatIds?.split("\n")).then(
                (found) => !late && setAnswer({ request, result: { found } }),
                (e: unknown) => !late && setAnswer({ request, result: { error: wordsOf(e, "Search failed.") } }),
            );
        }, PAUSE);
        return () => {
            late = true;
            clearTimeout(timer);
        };
    }, [source, query, chatIds, request]);
    return answer?.request === request ? answer.result : undefined;
}

/** Says how many messages couldn't be searched because they are still locked. */
const exceptText = (locked = 0): string =>
    locked ? `, except ${whole.format(locked)} ${locked === 1 ? "message" : "messages"} that can't be read yet` : "";

/** Says how far back a search went, so nobody takes missing results for an answer. */
function reachText({ count, since, whole: all, locked }: Found, here: boolean): string {
    if (all) return `Covers this whole chat${exceptText(locked)}.`;
    if (here && since !== undefined)
        return `Covers this chat back to ${dayName(since).replace(/^[TY]/, (c) => c.toLowerCase())}${exceptText(locked)}.`;
    const messages = `${whole.format(count)} ${count === 1 ? "message" : "messages"}`;
    return `Covers ${messages} this browser has read. Older ones may be missing.`;
}

/** The line above the results: how many there are, and what was searched. */
function searchStatus(answer: Answer | undefined, query: string, count: number, here: boolean): string {
    if (!answer) return "Searching…";
    if (!answer.found) return answer.error;
    const reach = reachText(answer.found, here);
    if (!query.trim()) return reach;
    if (!count) return `No message with those words. ${reach}`;
    if (answer.found.more) return `Showing the newest ${count}. ${reach}`;
    return `${count} ${count === 1 ? "result" : "results"}. ${reach}`;
}

/** One message that was found, with its chat unless only that one was searched. */
function Hit({ hit, c, query, scoped }: { scoped: boolean; hit: Entry; c: Conversation; query: string }) {
    return (
        <>
            {!scoped && <ConversationFace c={c} size={32} />}
            <span className="min-w-0 flex-1">
                <span className="flex items-baseline gap-2">
                    <span className="truncate font-medium">{scoped ? hit.sender : c.name}</span>
                    <span className="ml-auto shrink-0 text-xs text-soft">{listTime(hit.at)}</span>
                </span>
                <span className="line-clamp-2 text-sm text-soft [overflow-wrap:anywhere]">
                    {!scoped && (c.group || hit.sender === "You") && `${hit.sender}: `}
                    {snippet(hit.text, query).map((p, i) =>
                        p.hit ? (
                            <mark
                                key={i}
                                className="rounded-sm bg-tint font-semibold text-accent in-aria-selected:bg-page"
                            >
                                {p.text}
                            </mark>
                        ) : (
                            p.text
                        ),
                    )}
                </span>
            </span>
        </>
    );
}

/** The dialog to search the words of messages, in one chat or in all of them. */
export function SearchMessages({ onClose }: { onClose: () => void }) {
    const source = useSource();
    const { all, byId } = useInbox();
    const start = useUi((s) => s.search);
    const current = byId.get(useUi((s) => s.selected) ?? "");
    const [query, setQuery] = useState(start.query);
    const [here, setHere] = useState(start.here);
    // By its id at first, since the list may have changed since it was chosen.
    const [at, setAt] = useState<{ id?: string; index: number }>(start.at ?? { index: 0 });
    const setIndex = (n: number) => setAt({ index: n });
    const [round, setRound] = useState(0);
    const [finished, setFinished] = useState(false);
    const { busy, error, run } = useTask();
    const input = useRef<HTMLInputElement>(null);
    const list = useRef<HTMLDivElement>(null);
    const scope = here ? current : undefined;
    const chatIds = scope?.chats.map((c) => c.id).join("\n");
    const answer = useAnswer(query, chatIds, round);
    const owners = useMemo(() => new Map(all.flatMap((c) => c.chats.map((x) => [x.id, c] as const))), [all]);
    const hits = (answer?.found?.hits ?? []).flatMap((hit) => {
        const c = owners.get(hit.chatId);
        return c ? [{ hit, c }] : [];
    });
    const same = at.id === undefined ? -1 : hits.findIndex(({ hit }) => rowId(hit) === at.id);
    const active = Math.min(same < 0 ? at.index : same, hits.length - 1);
    useEffect(() => {
        list.current?.children[active]?.scrollIntoView({ block: "nearest" });
    }, [active]);

    const go = (n: number) => {
        const chosen = hits[n];
        if (!chosen) return;
        onClose();
        openAt(chosen.c, { chatId: chosen.hit.chatId, id: chosen.hit.id });
        // Afterwards, so that they belong to where the search led and not to where it began.
        useUi.setState({
            results: { query, here: !!scope, convo: chosen.c.id, at: { id: rowId(chosen.hit), index: n } },
        });
    };
    const further = async () => {
        setFinished(!(await source.searchFurther(chatIds?.split("\n"))));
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
                    aria-activedescendant={hits[active] ? `hit-${active}` : undefined}
                    aria-label="Search messages"
                    value={query}
                    placeholder="Search messages"
                    className="min-w-0 flex-1 bg-transparent py-3 text-[15px] outline-none placeholder:text-soft"
                    onChange={(e) => {
                        setQuery(e.target.value);
                        setIndex(0);
                    }}
                    onKeyDown={(e) => {
                        if (e.nativeEvent.isComposing) return;
                        const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
                        if (step && hits.length) {
                            e.preventDefault();
                            setIndex((active + step + hits.length) % hits.length);
                        } else if (e.key === "Enter") {
                            e.preventDefault();
                            go(active);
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
                            setQuery("");
                            setIndex(0);
                            input.current?.focus();
                        }}
                    >
                        <CircleX size={16} />
                    </button>
                )}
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
            {current && (
                <label className="flex items-center gap-2 px-4 pt-2.5 text-sm">
                    <input
                        type="checkbox"
                        checked={here}
                        disabled={busy}
                        onChange={(e) => {
                            setHere(e.target.checked);
                            setFinished(false);
                            setIndex(0);
                        }}
                        className="size-4 accent-(--accent)"
                    />
                    <span className="truncate">Only in {current.name}</span>
                </label>
            )}
            <div
                ref={list}
                id="hits"
                role="listbox"
                aria-busy={!answer}
                aria-label="Results"
                className="max-h-[52vh] overflow-y-auto p-1.5"
            >
                {hits.map(({ hit, c }, n) => (
                    /* eslint-disable-next-line jsx-a11y-x/click-events-have-key-events, jsx-a11y-x/interactive-supports-focus --
                       Focus stays in the text box, which names the active option. */
                    <div
                        key={rowId(hit)}
                        id={`hit-${n}`}
                        role="option"
                        aria-selected={n === active}
                        onMouseMove={() => setIndex(n)}
                        onClick={() => go(n)}
                        className="pick flex items-center gap-3.5 rounded-lg px-2.5 py-2 aria-selected:bg-tint"
                    >
                        <Hit scoped={!!scope} hit={hit} c={c} query={query} />
                    </div>
                ))}
            </div>

            <div className="flex min-h-11 flex-wrap items-center gap-x-3 border-t border-line px-4 py-1.5 text-xs text-soft">
                <p className="min-w-48 flex-1" role="status">
                    {error || searchStatus(answer, query, hits.length, !!scope)}
                </p>
                {found && !found.whole && !finished && (
                    <button
                        type="button"
                        disabled={busy}
                        onClick={() => run(further)}
                        className="rounded-md px-2 py-1 font-medium whitespace-nowrap text-ink hover:bg-hover disabled:opacity-60"
                    >
                        {busy ? "Getting older messages" : "Look further back"}
                    </button>
                )}
            </div>
        </Modal>
    );
}
