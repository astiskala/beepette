import { Tabs } from "@base-ui/react/tabs";
import { AtSign, MessagesSquare, Reply } from "lucide-react";
import { useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import type { Happening, Part } from "../domain/activity.ts";
import type { Entry } from "../domain/findable.ts";
import type { ListedThread, Why } from "../domain/threadList.ts";
import { replyCount, threadId } from "../domain/threads.ts";
import type { Conversation } from "../domain/inbox.ts";
import type { Activity as Found } from "../source/source.ts";
import { arrowStep } from "./arrows.ts";
import { openAt, openThreadAt } from "./actions.ts";
import { useActivity } from "./useActivity.ts";
import { ConversationFace, NetworkBadge, Waiting } from "./bits.tsx";
import { placeName, useInbox, useSource } from "./data.ts";
import { dayName, exact, listTime } from "./format.ts";
import { MessageKind } from "./SearchHit.tsx";
import { useUi, useParts } from "./state.ts";
import { ReadMore } from "./ReadMore.tsx";
import { useCurrentMessage } from "./useTarget.ts";
import { useTask } from "./useTask.ts";

/** The parts, with what each says when it is empty. */
const PARTS: { id: Part; label: string; empty?: string }[] = [
    { id: "all", label: "All" },
    { id: "mentions", label: "Mentions", empty: "No mentions" },
    { id: "replies", label: "Replies", empty: "No replies" },
    { id: "threads", label: "Threads", empty: "No threads" },
];
/** How many messages or threads to list at first, and to add each time. */
const STEP = 50;
const whole = new Intl.NumberFormat();
/** A number with what it counts. */
const some = (n: number, one: string, many: string) => `${whole.format(n)} ${n === 1 ? one : many}`;

/** What a row says about the chat it leads to, around its own words. */
interface Around {
    c: Conversation;
    chatId: string;
    /** Names the row. */
    id: string;
    at: number;
    /** What is new in it, in words. */
    fresh?: string | undefined;
    active: boolean;
    onOpen: () => void;
    children: ReactNode;
}

/** One line of Activity, with its chat and its network. */
function Line({ c, chatId, id, at, fresh, active, onOpen, children }: Around) {
    const { dir } = useInbox();
    const chat = c.chats.find((x) => x.id === chatId);
    const place = chat ? placeName(chat, dir) : "";
    const network =
        chat?.route.state === "clear"
            ? dir.networks.get(dir.accounts.get(chat.route.accountId)?.networkId ?? "")
            : undefined;
    return (
        <li className="border-b border-line py-1 last:border-b-0">
            <button
                type="button"
                data-activity={id}
                aria-current={active || undefined}
                onClick={onOpen}
                className="pick flex w-full items-start gap-3.5 rounded-lg px-2.5 py-2 text-left hover:bg-hover aria-[current]:bg-tint touch:active:bg-hover"
            >
                <ConversationFace c={c} size={38} />
                <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-2">
                        <span title={c.name} className={`truncate ${fresh ? "font-semibold" : "font-medium"}`}>
                            {c.name}
                        </span>
                        <time
                            dateTime={new Date(at).toISOString()}
                            title={exact(at)}
                            className="ml-auto shrink-0 text-xs text-soft tabular-nums"
                        >
                            {listTime(at)}
                        </time>
                        {fresh && (
                            <span
                                role="img"
                                aria-label={fresh}
                                className="size-2 shrink-0 self-center rounded-full bg-accent"
                            />
                        )}
                    </span>
                    <span className="flex items-center gap-1.5 text-xs text-soft">
                        <NetworkBadge network={network} size={14} />
                        <span title={place} className="truncate">
                            {place}
                        </span>
                    </span>
                    {children}
                </span>
            </button>
        </li>
    );
}

/** The words of a message, without what a spoiler covers. */
const Words = ({ e, sender }: { e: Entry; sender: boolean }) => (
    <>
        {sender && `${e.sender}: `}
        <MessageKind hit={e} />
        {e.spoils ? "Message with a spoiler" : e.text}
    </>
);

/** One message, and what it has to do with the person. */
function ActivityRow({ item: { entry: e, mention, reply, fresh }, c }: { item: Happening; c: Conversation }) {
    const active = useCurrentMessage(c, e.chatId, () => e.id);
    const one = mention ? "Mentioned you" : "Replied to you";
    const why = mention && reply ? "Mentioned and replied to you" : one;
    const Icon = mention ? AtSign : Reply;
    return (
        <Line
            {...{ c, chatId: e.chatId, id: e.id, at: e.at, active }}
            fresh={fresh ? "New" : undefined}
            onOpen={() => openAt(c, { chatId: e.chatId, id: e.id })}
        >
            <span className="mt-1 line-clamp-2 text-sm wrap-anywhere">
                <Words e={e} sender={c.group} />
            </span>
            <span className="mt-1 flex items-center gap-1 text-xs text-soft">
                <Icon size={13} className="shrink-0" /> {why}
            </span>
        </Line>
    );
}

const WHY: Record<Why, string> = { started: "You started it", replied: "You replied", mentioned: "Mentioned you" };

/** One thread: what it started with, its latest reply, and how many there are. */
function ThreadRow({ t, c }: { t: ListedThread; c: Conversation }) {
    const active = useUi((s) => s.thread?.chatId === t.chatId && s.thread.root === t.root);
    const { chatId, root, first, last, count, complete, fresh, why } = t;
    return (
        <Line
            {...{ c, chatId, id: threadId(chatId, root), at: last.at, active }}
            fresh={fresh ? `${replyCount(fresh)} new` : undefined}
            onOpen={() => openThreadAt(c, { chatId, root, from: last.id })}
        >
            <span className="mt-1 line-clamp-2 text-sm wrap-anywhere">
                {first ? <Words e={first} sender /> : <span className="text-soft">First message not available</span>}
            </span>
            <span className="mt-1 line-clamp-2 border-l-2 border-line pl-2 text-sm wrap-anywhere text-soft">
                <span className="sr-only">Latest reply, </span>
                <Words e={last} sender />
            </span>
            <span className="mt-1 flex items-center gap-1 text-xs text-soft">
                <MessagesSquare size={13} className="shrink-0" />
                {replyCount(count)}
                {!complete && " known"}
                {why && ` · ${WHY[why]}`}
            </span>
        </Line>
    );
}

/** Whether to list the threads of others too. */
function EveryThread() {
    const { everyThread, set } = useParts("everyThread", "set");
    return (
        <label className="flex min-h-8 items-center justify-between gap-3 px-2.5 py-1.5 text-sm touch:min-h-11">
            Include threads you aren't in
            <input
                type="checkbox"
                checked={everyThread}
                onChange={(e) => set({ everyThread: e.target.checked })}
                className="switch"
            />
        </label>
    );
}

/** Says how much was looked through, so that nobody takes what is missing for an answer. */
function reachOf({ count, since, whole: all, locked, pending, unsorted, cleared }: Found, threads: boolean): string {
    if (cleared) {
        return "The search index of this browser was cleared. Activity comes from it, so nothing shows here until you rebuild it.";
    }
    const except = locked
        ? ` ${some(locked, "message", "messages")} can't be read yet and ${locked === 1 ? "isn't" : "aren't"} included.`
        : "";
    const more = pending ? ` ${some(pending, "chat is", "chats are")} still to be read again, so more may appear.` : "";
    if (threads && unsorted) {
        return `${some(unsorted, "chat was", "chats were")} read before Beepette kept track of threads. Rebuild the search index to find older threads.${except}`;
    }
    if (all) return `Covers everything in these chats.${except}`;
    const back =
        since === undefined ? "" : `, the oldest from ${dayName(since).replace(/^[TY]/, (c) => c.toLowerCase())}`;
    return `Covers ${some(count, "message", "messages")} this browser has read${back}. Older ones may be missing.${except}${more}`;
}

/** What the list covers, and the button to cover more. */
function Coverage({ found, chatIds, threads }: { found: Found; chatIds: string[] | undefined; threads: boolean }) {
    const source = useSource();
    const task = useTask();
    const [finished, setFinished] = useState(false);
    const further = async () => setFinished(!(await source.searchFurther(chatIds)));
    const again = found.cleared ?? (threads && found.unsorted > 0);
    const offer = again || !finished;
    return (
        <div className="px-2.5 pt-3 pb-2 text-xs text-soft">
            <p role="status">{task.error === "" ? reachOf(found, threads) : task.error}</p>
            {offer && (
                <ReadMore
                    found={{ whole: found.whole && !again, cleared: again }}
                    task={task}
                    further={further}
                    className="side-btn mt-2 text-ink"
                />
            )}
        </div>
    );
}

/** The arrow keys move between the messages. */
function onArrow(e: KeyboardEvent<HTMLElement>): void {
    const step = arrowStep(e.key);
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-activity]")];
    const next = step && all[all.indexOf(e.target as HTMLElement) + step];
    if (!next || !all.includes(e.target as HTMLElement)) return;
    e.preventDefault();
    next.focus();
}

/** The messages of one part. */
function PartList({ part, empty }: { part: Part; empty: ReactNode }) {
    const { all, labels } = useInbox();
    const network = useUi((s) => s.network);
    const label = useUi((s) => labels.find((l) => l.id === s.label)?.id);
    const [most, setMost] = useState(STEP);
    const everyThread = useUi((s) => part === "threads" && s.everyThread);
    const { found, error, chatIds } = useActivity({ network, label }, part, most, everyThread);
    const owners = useMemo(() => new Map(all.flatMap((c) => c.chats.map((x) => [x.id, c] as const))), [all]);
    if (!found) {
        return (
            <p className="px-6 py-16 text-center text-sm text-soft">
                {error ?? <Waiting>Looking for activity</Waiting>}
            </p>
        );
    }
    const none = PARTS.find((p) => p.id === part)?.empty;
    const shown = found.items.length + found.threads.length;
    return (
        <>
            {part === "threads" && !found.cleared && <EveryThread />}
            {!shown && !found.cleared && (none ? <p className="px-6 py-16 text-center font-medium">{none}</p> : empty)}
            <ul aria-label="Activity" hidden={!shown} onKeyDown={onArrow}>
                {found.items.map((item) => {
                    const c = owners.get(item.entry.chatId);
                    return c && <ActivityRow key={`${item.entry.chatId} ${item.entry.id}`} item={item} c={c} />;
                })}
                {found.threads.map((t) => {
                    const c = owners.get(t.chatId);
                    return c && <ThreadRow key={threadId(t.chatId, t.root)} t={t} c={c} />;
                })}
            </ul>
            {found.counts[part] > shown && (
                <button type="button" className="side-btn mx-auto mt-2" onClick={() => setMost(most + STEP)}>
                    Show more
                </button>
            )}
            <Coverage
                found={found}
                chatIds={(network ?? label) === undefined ? undefined : chatIds}
                threads={part === "threads"}
            />
        </>
    );
}

/** The messages that mention the person or reply to them, and threads, in place of the chats. It shows `empty` if there are none. */
export function Activity({ empty }: { empty: ReactNode }) {
    const { labels } = useInbox();
    const {
        activity: part,
        everyThread,
        network,
        label,
        set,
    } = useParts("activity", "everyThread", "network", "label", "set");
    const scope = { network, label: labels.find((l) => l.id === label)?.id };
    const counts = useActivity(scope, "all", 0, everyThread).found?.counts;
    return (
        <Tabs.Root
            value={part}
            onValueChange={(v: Part) => set({ activity: v })}
            className="flex min-h-0 flex-1 flex-col"
        >
            <Tabs.List aria-label="Kind of activity" className="@container border-b border-line px-3 pb-2">
                <div className="flex flex-wrap @min-[22rem]:gap-1">
                    {PARTS.map(({ id, label: name }) => (
                        <Tabs.Tab
                            key={id}
                            value={id}
                            className="group flex min-h-8 items-center gap-1 rounded-lg border border-transparent px-1.5 text-sm @min-[22rem]:gap-1.5 @min-[22rem]:px-2.5 hover:bg-hover aria-selected:border-accent aria-selected:bg-tint touch:min-h-10"
                        >
                            {name}
                            {counts && (
                                // A narrow list has no room for four numbers, so there only the open part shows its own.
                                <span className="text-xs text-soft tabular-nums @max-[22rem]:not-group-aria-selected:sr-only">
                                    {whole.format(counts[id])}
                                </span>
                            )}
                        </Tabs.Tab>
                    ))}
                </div>
            </Tabs.List>
            {PARTS.map(({ id }) => (
                <Tabs.Panel
                    key={id}
                    value={id}
                    tabIndex={-1}
                    className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2 [scrollbar-width:thin]"
                >
                    {/* A new network or label starts at the top, with the first few again. */}
                    <PartList key={`${network} ${label}`} part={id} empty={empty} />
                </Tabs.Panel>
            ))}
        </Tabs.Root>
    );
}
