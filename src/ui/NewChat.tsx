import { useMemo, useState } from "react";
import { newContacts } from "../domain/direct.ts";
import { forwardOptions, type Conversation } from "../domain/inbox.ts";
import { byName, type Reachable } from "../domain/newChats.ts";
import { fold } from "../domain/text.ts";
import type { Chat } from "../domain/types.ts";
import type { Starter } from "../source/source.ts";
import { open, startDirect, startWith } from "./actions.ts";
import { ConversationFace, Waiting } from "./bits.tsx";
import { accountName, placeName, placesOf, useInbox, useSnapshot, useSource } from "./data.ts";
import { Lookups, PersonRow } from "./Lookup.tsx";
import { ComingPeople } from "./FirstLoad.tsx";
import { DialogHead, Modal } from "./Modal.tsx";
import { NewGroup } from "./NewGroup.tsx";
import { useReach, type Reach } from "./useReach.ts";

/** How many people are listed at once. */
const MOST = 50;
/** How many recent chats come before the people while nothing is typed. */
const RECENT = 5;

/** Someone without a chat that shows, and how to start one. */
interface Contact {
    key: string;
    person: Pick<Reachable, "name" | "picture">;
    detail: string;
    /** Listed below those who were there first. */
    late: boolean;
    start: () => void;
}

/** The accounts where a direct chat can be started with anyone, rather than only with members of a group. */
const direct = (reach: Reach[]): Reach[] => reach.filter((r) => r.starter.ways);

/** The people to start a chat with: contacts where the network gives them, and elsewhere the members of groups. */
function useContacts(reach: Reach[] | undefined, begin: (starter: Starter, person: Reachable) => void): Contact[] {
    const source = useSource();
    const { all, dir } = useInbox();
    const { chats } = useSnapshot();
    return useMemo(() => {
        if (!reach) return [];
        const able = direct(reach);
        const covered = new Set(able.map((r) => r.starter.accountId));
        const isCovered = (c: Chat) => c.route.state === "clear" && covered.has(c.route.accountId);
        return [
            ...able.flatMap(({ starter, people, late }) =>
                people
                    // Someone with a chat is found through it. If it is hidden, this doesn't reveal it.
                    .filter((p) => !p.chatId)
                    .map((p) => ({
                        key: JSON.stringify([starter.accountId, p.id]),
                        person: p,
                        late,
                        detail: [accountName(starter.accountId, dir), p.detail].filter(Boolean).join(" · "),
                        start: () => begin(starter, p),
                    })),
            ),
            ...newContacts(chats)
                .filter(({ from }) => !isCovered(from))
                .map(({ from, person }) => ({
                    key: JSON.stringify([from.id, person.id]),
                    person,
                    late: false,
                    detail: `${placeName(from, dir)} · In ${from.name}`,
                    start: () => void startDirect(source, all, from, person.id, person.name),
                })),
        ].toSorted((a, b) => Number(a.late) - Number(b.late) || byName(a.person, b.person));
    }, [reach, chats, dir, all, source, begin]);
}

/** The chats there are already, which open right away. */
function Existing({
    options,
    title,
    onOpen,
}: {
    options: Conversation[];
    title: string;
    onOpen: (c: Conversation) => void;
}) {
    const { dir } = useInbox();
    if (!options.length) return null;
    return (
        <section aria-label="Existing chats">
            <h3 className="px-2 py-1 text-xs font-medium text-soft">{title}</h3>
            {options.map((c) => (
                <button
                    type="button"
                    className="pick flex min-h-11 w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-hover"
                    key={c.id}
                    onClick={() => onOpen(c)}
                >
                    <ConversationFace c={c} size={32} />
                    <span className="min-w-0">
                        <span className="block truncate">{c.name}</span>
                        <span className="block text-xs text-soft">{placesOf(c, dir).full}</span>
                    </span>
                </button>
            ))}
        </section>
    );
}

/** Says what can't be done here, and only that. */
function Limits({ reach }: { reach: Reach[] }) {
    const { dir } = useInbox();
    const able = new Set(direct(reach).map((r) => r.starter.accountId));
    const names = (ids: string[]) => ids.map((id) => accountName(id, dir)).join(", ");
    const without = [...dir.accounts.keys()].filter((id) => !able.has(id));
    const partial = reach.filter((r) => r.partial).map((r) => r.starter.accountId);
    const loading = reach.filter((r) => r.loading).map((r) => r.starter.accountId);
    return (
        <>
            {loading.length > 0 && <Waiting>Loading people on {names(loading)}</Waiting>}
            {partial.length > 0 && <p>Couldn&apos;t load your contacts on {names(partial)}.</p>}
            {without.length > 0 && (
                <p>On {names(without)}, only people from your groups are listed. Start other chats in Beeper.</p>
            )}
        </>
    );
}

/** Says which people are listed, as far as that isn't clear. */
function Outlook({ on, shown, reach }: { on: boolean; shown: boolean; reach: Reach[] | undefined }) {
    if (!on) return <p>Only existing chats are available right now.</p>;
    if (!shown) return <Waiting>Loading people</Waiting>;
    return reach && <Limits reach={reach} />;
}

/** Finds a chat or a person on any account, and leads to new groups. Nothing in it marks a chat as read. */
export function NewChat({ onClose }: { onClose: () => void }) {
    const source = useSource();
    const { all } = useInbox();
    const on = useSnapshot().changes === "on";
    const { reach, shown } = useReach();
    const [query, setQuery] = useState("");
    const [group, setGroup] = useState(false);
    const begin = useMemo(
        () => (starter: Starter, person: Reachable) =>
            void startWith(source, all, person.name, () => starter.start(person)),
        [source, all],
    );
    const contacts = useContacts(on && shown ? reach : undefined, begin);
    const grouping = (reach ?? []).filter((r) => r.starter.group);
    if (group && grouping.length > 0) return <NewGroup reach={grouping} onClose={onClose} />;
    const q = fold(query.trim());
    const people = contacts.filter(({ person, detail }) => fold(`${person.name} ${detail}`).includes(q));
    const existing = forwardOptions(all, query).slice(0, q ? undefined : RECENT);
    const starters = direct(reach ?? []).map((r) => r.starter);
    /** Closes the dialog first, so that the chat gets the focus. */
    const leave = (then: () => void) => {
        onClose();
        then();
    };
    return (
        <Modal label="New chat" onClose={onClose} className="my-auto w-[min(30rem,calc(100vw-2rem))]">
            {/* Its height doesn't follow what is in it, or it would jump once the people are there and with each key. */}
            <div className="flex h-[min(38rem,85dvh)] flex-col">
                <DialogHead title="New chat" onClose={onClose} />
                <div className="flex shrink-0 gap-2 px-4 py-3">
                    <input
                        data-first
                        type="search"
                        className="field"
                        aria-label="Find a person or chat"
                        placeholder="Name, number or username"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                    />
                    {(grouping.length > 0 || !reach) && (
                        <button
                            type="button"
                            disabled={!grouping.length}
                            className="side-btn shrink-0"
                            onClick={() => setGroup(true)}
                        >
                            New group
                        </button>
                    )}
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2 text-sm" key={q}>
                    <Existing
                        options={existing}
                        title={q ? "Existing chats" : "Recent chats"}
                        onOpen={(c) => leave(() => open(source, c))}
                    />
                    {((on && !shown) || people.length > 0) && (
                        <section aria-label="People">
                            <h3 className="px-2 py-1 text-xs font-medium text-soft">Start a chat</h3>
                            {!shown && <ComingPeople />}
                            {people.slice(0, MOST).map(({ key, person, detail, start }) => (
                                <PersonRow key={key} person={person} detail={detail} onPick={() => leave(start)} />
                            ))}
                            {people.length > MOST && <p className="p-2 text-soft">Type a name to see the others.</p>}
                        </section>
                    )}
                    {shown && !reach?.some((r) => r.loading) && !people.length && !existing.length && (
                        <p className="p-4 text-center text-soft">No matching people or chats.</p>
                    )}
                    <Lookups
                        starters={starters}
                        typed={query}
                        onPick={(starter, person) => leave(() => begin(starter, person))}
                    />
                </div>
                <div role="status" className="border-t border-line px-4 py-3 text-xs text-soft empty:hidden">
                    <Outlook on={on} shown={shown} reach={reach} />
                </div>
            </div>
        </Modal>
    );
}
