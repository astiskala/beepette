/** @file How a message looks in a list of messages from several chats. */

import type { Entry } from "../domain/findable.ts";
import type { Conversation } from "../domain/inbox.ts";
import { snippet } from "../domain/search.ts";
import { ConversationFace } from "./bits.tsx";
import { listTime } from "./format.ts";
import { KINDS } from "./searchParts.ts";

/** What kind of file a message is, by its picture or, without any words, by name too. A sticker has only its name. */
function FileKind({ hit }: { hit: Entry }) {
    if (hit.sticker) return "Sticker";
    const kind = KINDS.find((k) => k.id === hit.kind);
    if (!kind) return null;
    const { icon: Icon, one } = kind;
    return (
        <>
            <Icon size={13} role="img" aria-label={hit.text ? one : undefined} className="mr-1 inline align-[-2px]" />
            {!hit.text && one}
        </>
    );
}

/** What to know about a message before its words: that it came unencrypted, and what kind of file it is. */
export const MessageKind = ({ hit }: { hit: Entry }) => (
    <>
        {hit.unencrypted && "Not encrypted: "}
        <FileKind hit={hit} />
    </>
);

/** One message that was found, with its chat unless only that one was searched. */
export function SearchHit({ hit, c, query, scoped }: { scoped: boolean; hit: Entry; c: Conversation; query: string }) {
    return (
        <>
            {!scoped && <ConversationFace c={c} size={32} />}
            <span className="min-w-0 flex-1">
                <span className="flex items-baseline gap-2">
                    <span className="truncate font-medium">{scoped ? hit.sender : c.name}</span>
                    <span className="ml-auto shrink-0 text-xs text-soft">{listTime(hit.at)}</span>
                </span>
                <span className="line-clamp-2 text-sm text-soft [overflow-wrap:anywhere]">
                    {!scoped && (c.group || hit.mine) && `${hit.sender}: `}
                    <MessageKind hit={hit} />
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
