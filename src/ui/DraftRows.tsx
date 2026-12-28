/** @file The chats with a draft, as the Drafts filter lists them, and what can be done to all of them. */

import { Paperclip, Trash2 } from "lucide-react";
import { useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { partsOf } from "../domain/threads.ts";
import { networkIdOf, type Conversation } from "../domain/inbox.ts";
import { neighbour } from "./actions.ts";
import { ConversationFace, NetworkBadge } from "./bits.tsx";
import { Confirm } from "./Confirm.tsx";
import { memberName, placeName, useInbox } from "./data.ts";
import { countFiles, discardDrafts, useDrafted, useDraftOf } from "./draftList.ts";
import { exact, listTime } from "./format.ts";
import { useUi } from "./state.ts";
import { useRoute } from "./useRoute.ts";

/** Where a draft would go now, or that the person still has to choose. */
function Destination({ c, id, others }: { c: Conversation; id: string; others: number }) {
    const { dir } = useInbox();
    const reply = useUi((s) => s.replies[id]);
    const thread = partsOf(id);
    const { target } = useRoute(c, thread ?? reply);
    const files = useUi((s) => s.attached[id]?.length ?? 0);
    const name = target && (c.merged ? memberName(target, c, dir) : placeName(target, dir));
    return (
        <span className="flex items-center gap-1.5 text-xs text-soft">
            <NetworkBadge network={target && dir.networks.get(networkIdOf(target, dir.accounts) ?? "")} size={14} />
            <span title={name} className="truncate">
                {name ? `To ${thread ? "a thread on " : ""}${name}` : "No network chosen yet"}
            </span>
            {files > 0 && (
                <span className="flex shrink-0 items-center gap-1 font-medium text-ink">
                    <Paperclip size={12} aria-hidden /> {countFiles(files)}
                </span>
            )}
            {others > 0 && <span className="shrink-0">and {others} more</span>}
        </span>
    );
}

/** One chat with a draft: its words, where they would go and when they were last changed. The rest is what a press and its menu do. */
export function DraftRow({
    c,
    tick,
    ...press
}: ButtonHTMLAttributes<HTMLButtonElement> & {
    c: Conversation;
    /** Shows whether it is picked, while chats are. */
    tick: ReactNode;
}) {
    const active = useUi((s) => s.selected === c.id);
    const { id, text, others } = useDraftOf(c);
    const at = useUi((s) => s.draftedAt[id]);
    const words = useUi((s) => !!s.drafts[id]?.trim());
    const names = useUi((s) => s.attached[id]?.map((f) => f.info.name).join(", "));
    return (
        <button
            {...press}
            type="button"
            data-chat={c.id}
            aria-current={active || undefined}
            className="flex h-(--row) w-full items-center gap-3.5 pick rounded-lg touch:active:bg-hover pr-11 touch:pr-13 pl-2.5 text-left hover:bg-hover aria-[current]:bg-tint"
        >
            {tick}
            <ConversationFace c={c} size={38} />
            <span className="min-w-0 flex-1">
                <span className="flex items-baseline gap-2">
                    <span title={c.name} className="truncate font-medium">
                        {c.name}
                    </span>
                    {at !== undefined && text && (
                        <time
                            dateTime={new Date(at).toISOString()}
                            title={`Last changed ${exact(at)}`}
                            className="ml-auto shrink-0 text-xs text-soft tabular-nums"
                        >
                            {listTime(at)}
                        </time>
                    )}
                </span>
                <span className="block truncate text-sm">
                    {(words ? text : names) ?? <span className="text-soft">No draft</span>}
                </span>
                {text && <Destination c={c} id={id} others={others} />}
            </span>
        </button>
    );
}

/** Discards the drafts of one chat in the list, without opening it. */
export function DiscardDraft({ c, order }: { c: Conversation; order: Conversation[] }) {
    const { text, others } = useDraftOf(c);
    if (!text) return null;
    const drafts = others ? `${others + 1} drafts` : "draft";
    return (
        <button
            type="button"
            className="icon-btn absolute top-1/2 right-1.5 -translate-y-1/2"
            aria-label={`Discard the ${drafts} to ${c.name}`}
            title={`Discard ${drafts}`}
            onClick={() => discardDrafts([c], neighbour(order, c.id))}
        >
            <Trash2 size={16} />
        </button>
    );
}

/** Says how many drafts the list shows, and discards them all once the person confirms. */
export function DraftsHead({ order }: { order: Conversation[] }) {
    const { drafted, count: n, files } = useDrafted(order);
    const [asking, setAsking] = useState(false);
    if (!n) return null;
    const drafts = n === 1 ? "1 draft" : `${n} drafts`;
    return (
        <div className="mb-1 border-b border-line px-2.5 pb-1.5 text-sm text-soft">
            <div className="flex items-center">
                <span className="flex-1">{drafts}</span>
                <button
                    type="button"
                    className="-mr-2 rounded-lg px-2 py-1 touch:min-h-10 font-medium text-ink hover:bg-hover"
                    onClick={() => setAsking(true)}
                >
                    Discard all
                </button>
            </div>
            {files > 0 && <p className="text-xs">Attached files are lost when the page is closed or reloaded.</p>}
            {asking && (
                <Confirm
                    label="Discard drafts"
                    title={n === 1 ? "Discard this draft?" : `Discard all ${n} drafts in this list?`}
                    action="Discard"
                    onClose={() => setAsking(false)}
                    onConfirm={() => {
                        setAsking(false);
                        discardDrafts(drafted);
                        return Promise.resolve();
                    }}
                >
                    <p className="mt-2 text-sm text-soft">
                        What you wrote{files ? ` and ${countFiles(files)}` : ""} will be deleted from this browser.
                    </p>
                </Confirm>
            )}
        </div>
    );
}
