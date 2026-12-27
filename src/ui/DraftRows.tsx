/** @file The chats with a draft, as the Drafts filter lists them, and what can be done to all of them. */

import { Paperclip, Trash2 } from "lucide-react";
import { useState, type ButtonHTMLAttributes, type MouseEvent } from "react";
import { networkIdOf, type Conversation } from "../domain/inbox.ts";
import { neighbour, open } from "./actions.ts";
import { ConversationFace, NetworkBadge } from "./bits.tsx";
import { Confirm } from "./Confirm.tsx";
import { memberName, placeName, useInbox, useSource } from "./data.ts";
import { countFiles, discardDrafts, useDrafted, useDraftText } from "./draftList.ts";
import { exact, listTime } from "./format.ts";
import { useUi } from "./state.ts";
import { useRoute } from "./useRoute.ts";

/** Where a draft would go now, or that the person still has to choose. */
function Destination({ c }: { c: Conversation }) {
    const { dir } = useInbox();
    const { target } = useRoute(
        c,
        useUi((s) => s.replies[c.id]),
    );
    const files = useUi((s) => s.attached[c.id]?.length ?? 0);
    const name = target && (c.merged ? memberName(target, c, dir) : placeName(target, dir));
    return (
        <span className="flex items-center gap-1.5 text-xs text-soft">
            <NetworkBadge network={target && dir.networks.get(networkIdOf(target, dir.accounts) ?? "")} size={14} />
            <span title={name} className="truncate">
                {name ? `To ${name}` : "No network chosen yet"}
            </span>
            {files > 0 && (
                <span className="flex shrink-0 items-center gap-1 font-medium text-ink">
                    <Paperclip size={12} aria-hidden /> {countFiles(files)}
                </span>
            )}
        </span>
    );
}

/** One chat with a draft: its words, where they would go and when they were last changed. The rest is for its menu. */
export function DraftRow({
    c,
    pressed,
    ...menu
}: ButtonHTMLAttributes<HTMLButtonElement> & {
    c: Conversation;
    /** Whether a click only ends the long press that opened the menu. */
    pressed: (e: MouseEvent<HTMLElement>) => boolean;
}) {
    const source = useSource();
    const active = useUi((s) => s.selected === c.id);
    const at = useUi((s) => s.draftedAt[c.id]);
    const text = useDraftText(c.id);
    const words = useUi((s) => !!s.drafts[c.id]?.trim());
    const names = useUi((s) => s.attached[c.id]?.map((f) => f.info.name).join(", "));
    return (
        <button
            {...menu}
            type="button"
            data-chat={c.id}
            aria-current={active || undefined}
            onClick={(e) => !pressed(e) && open(source, c)}
            className="flex h-19 w-full items-center gap-3.5 pick rounded-lg touch:active:bg-hover pr-11 touch:pr-13 pl-2.5 text-left hover:bg-hover aria-[current]:bg-tint"
        >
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
                {text && <Destination c={c} />}
            </span>
        </button>
    );
}

/** Discards the draft of one chat in the list, without opening it. */
export function DiscardDraft({ c, order }: { c: Conversation; order: Conversation[] }) {
    if (!useDraftText(c.id)) return null;
    return (
        <button
            type="button"
            className="icon-btn absolute top-1/2 right-1.5 -translate-y-1/2"
            aria-label={`Discard the draft to ${c.name}`}
            title="Discard draft"
            onClick={() => discardDrafts([c], neighbour(order, c.id))}
        >
            <Trash2 size={16} />
        </button>
    );
}

/** Says how many drafts the list shows, and discards them all once the person confirms. */
export function DraftsHead({ order }: { order: Conversation[] }) {
    const { drafted, files } = useDrafted(order);
    const [asking, setAsking] = useState(false);
    const n = drafted.length;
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
                        Nothing is sent.
                    </p>
                </Confirm>
            )}
        </div>
    );
}
