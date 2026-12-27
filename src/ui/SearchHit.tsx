import type { Entry } from "../domain/findable.ts";
import type { Conversation } from "../domain/inbox.ts";
import { snippet } from "../domain/search.ts";
import { ConversationFace } from "./bits.tsx";
import { listTime } from "./format.ts";
import { KINDS } from "./searchParts.ts";

/** What kind of file was found, by its picture or, without any words, by name too. */
function FileKind({ hit }: { hit: Entry }) {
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

/** One message that was found, with its chat unless only that one was searched. */
export function SearchHit({ hit, c, query, scoped }: { scoped: boolean; hit: Entry; c: Conversation; query: string }) {
    // A bookmark that search has read nothing of.
    const unknown = !hit.sender;
    return (
        <>
            {!scoped && <ConversationFace c={c} size={32} />}
            <span className="min-w-0 flex-1">
                <span className="flex items-baseline gap-2">
                    <span className="truncate font-medium">{scoped ? hit.sender || "Message" : c.name}</span>
                    <span className="ml-auto shrink-0 text-xs text-soft">{listTime(hit.at)}</span>
                </span>
                <span className="line-clamp-2 text-sm text-soft [overflow-wrap:anywhere]">
                    {unknown && "Open it to see it"}
                    {!unknown && !scoped && (c.group || hit.mine) && `${hit.sender}: `}
                    <FileKind hit={hit} />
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
