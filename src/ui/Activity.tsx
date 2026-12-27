import { Tabs } from "@base-ui/react/tabs";
import { AtSign, Reply } from "lucide-react";
import { useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import type { Happening, Part } from "../domain/activity.ts";
import type { Conversation } from "../domain/inbox.ts";
import type { Activity as Found } from "../source/source.ts";
import { openAt } from "./actions.ts";
import { useActivity } from "./useActivity.ts";
import { ConversationFace, NetworkBadge } from "./bits.tsx";
import { placeName, useInbox, useSource } from "./data.ts";
import { dayName, exact, listTime } from "./format.ts";
import { MessageKind } from "./SearchHit.tsx";
import { useUi } from "./state.ts";
import { useTask } from "./useTask.ts";

/** The parts, with what each says when it is empty. */
const PARTS: { id: Part; label: string; empty?: string }[] = [
    { id: "all", label: "All" },
    { id: "mentions", label: "Mentions", empty: "No mentions" },
    { id: "replies", label: "Replies", empty: "No replies" },
];
/** How many messages to list at first, and to add each time. */
const STEP = 50;
const whole = new Intl.NumberFormat();
/** A number with what it counts. */
const some = (n: number, one: string, many: string) => `${whole.format(n)} ${n === 1 ? one : many}`;

/** One message, with its chat, its network and what it has to do with the person. */
function ActivityRow({ item: { entry: e, mention, reply, fresh }, c }: { item: Happening; c: Conversation }) {
    const { dir } = useInbox();
    const active = useUi((s) => s.selected === c.id);
    const chat = c.chats.find((x) => x.id === e.chatId);
    const place = chat ? placeName(chat, dir) : "";
    const network =
        chat?.route.state === "clear"
            ? dir.networks.get(dir.accounts.get(chat.route.accountId)?.networkId ?? "")
            : undefined;
    const why = mention && reply ? "Mentioned and replied to you" : mention ? "Mentioned you" : "Replied to you";
    const Icon = mention ? AtSign : Reply;
    return (
        <li className="border-b border-line py-1 last:border-b-0">
            <button
                type="button"
                data-activity={e.id}
                aria-current={active || undefined}
                onClick={() => openAt(c, { chatId: e.chatId, id: e.id })}
                className="pick flex w-full items-start gap-3.5 rounded-lg px-2.5 py-2 text-left hover:bg-hover aria-[current]:bg-tint touch:active:bg-hover"
            >
                <ConversationFace c={c} size={38} />
                <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-2">
                        <span title={c.name} className={`truncate ${fresh ? "font-semibold" : "font-medium"}`}>
                            {c.name}
                        </span>
                        <time
                            dateTime={new Date(e.at).toISOString()}
                            title={exact(e.at)}
                            className="ml-auto shrink-0 text-xs text-soft tabular-nums"
                        >
                            {listTime(e.at)}
                        </time>
                        {fresh && (
                            <span
                                role="img"
                                aria-label="New"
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
                    <span className="mt-1 line-clamp-2 text-sm wrap-anywhere">
                        {c.group && `${e.sender}: `}
                        <MessageKind hit={e} />
                        {e.spoils ? "Message with a spoiler" : e.text}
                    </span>
                    <span className="mt-1 flex items-center gap-1 text-xs text-soft">
                        <Icon size={13} className="shrink-0" /> {why}
                    </span>
                </span>
            </button>
        </li>
    );
}

/** Says how much was looked through, so that nobody takes what is missing for an answer. */
function reachOf({ count, since, whole: all, locked, pending, cleared }: Found): string {
    if (cleared) return "The search index of this browser was cleared, so there is nothing to look through.";
    const except = locked
        ? ` ${some(locked, "message", "messages")} can't be read yet and ${locked === 1 ? "isn't" : "aren't"} included.`
        : "";
    const more = pending ? ` ${some(pending, "chat is", "chats are")} still being read again, so more may appear.` : "";
    if (all) return `Covers everything in these chats.${except}`;
    const back =
        since === undefined ? "" : `, the oldest from ${dayName(since).replace(/^[TY]/, (c) => c.toLowerCase())}`;
    return `Covers ${some(count, "message", "messages")} this browser has read${back}. Older ones may be missing.${except}${more}`;
}

/** What the list covers, and the button to cover more. */
function Coverage({ found, chatIds }: { found: Found; chatIds: string[] | undefined }) {
    const source = useSource();
    const { busy, error, run } = useTask();
    const [finished, setFinished] = useState(false);
    const further = async () => setFinished(!(await source.searchFurther(chatIds)));
    const offer = found.cleared ?? (!found.whole && !finished);
    return (
        <div className="px-2.5 pt-3 pb-2 text-xs text-soft">
            <p role="status">{error === "" ? reachOf(found) : error}</p>
            <p className="mt-1">
                A mention counts when someone picks you in their app, not when they only type your name.
            </p>
            {offer && (
                <button
                    type="button"
                    className="side-btn mt-2 text-ink disabled:opacity-60"
                    disabled={busy}
                    onClick={() => run(found.cleared ? () => source.searchCare.rebuild() : further)}
                >
                    {found.cleared
                        ? busy
                            ? "Reading messages"
                            : "Rebuild the index"
                        : busy
                          ? "Getting older messages"
                          : "Look further back"}
                </button>
            )}
        </div>
    );
}

/** The arrow keys move between the messages. */
function onArrow(e: KeyboardEvent<HTMLElement>): void {
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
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
    const { found, error, chatIds } = useActivity({ network, label }, part, most);
    const owners = useMemo(() => new Map(all.flatMap((c) => c.chats.map((x) => [x.id, c] as const))), [all]);
    if (!found) return <p className="px-6 py-16 text-center text-sm text-soft">{error ?? "Looking for activity…"}</p>;
    const none = PARTS.find((p) => p.id === part)?.empty;
    return (
        <>
            {!found.items.length &&
                !found.cleared &&
                (none ? <p className="px-6 py-16 text-center font-medium">{none}</p> : empty)}
            {}
            <ul aria-label="Activity" hidden={!found.items.length} onKeyDown={onArrow}>
                {found.items.map((item) => {
                    const c = owners.get(item.entry.chatId);
                    return c && <ActivityRow key={`${item.entry.chatId} ${item.entry.id}`} item={item} c={c} />;
                })}
            </ul>
            {found.counts[part] > found.items.length && (
                <button type="button" className="side-btn mx-auto mt-2" onClick={() => setMost(most + STEP)}>
                    Show more
                </button>
            )}
            <Coverage found={found} chatIds={(network ?? label) === undefined ? undefined : chatIds} />
        </>
    );
}

/** The messages that mention the person or reply to them, in place of the chats. It shows `empty` if there are none. */
export function Activity({ empty }: { empty: ReactNode }) {
    const { labels } = useInbox();
    const { activity: part, network, label, set } = useUi();
    const scope = { network, label: labels.find((l) => l.id === label)?.id };
    const counts = useActivity(scope, "all", 0).found?.counts;
    return (
        <Tabs.Root
            value={part}
            onValueChange={(v: Part) => set({ activity: v })}
            className="flex min-h-0 flex-1 flex-col"
        >
            <Tabs.List aria-label="Kind of activity" className="flex gap-1 border-b border-line px-3 pb-2">
                {PARTS.map(({ id, label: name }) => (
                    <Tabs.Tab
                        key={id}
                        value={id}
                        className="flex min-h-8 items-center gap-1.5 rounded-lg border border-transparent px-2.5 text-sm hover:bg-hover aria-selected:border-accent aria-selected:bg-tint touch:min-h-10"
                    >
                        {name}
                        {counts && <span className="text-xs text-soft tabular-nums">{whole.format(counts[id])}</span>}
                    </Tabs.Tab>
                ))}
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
