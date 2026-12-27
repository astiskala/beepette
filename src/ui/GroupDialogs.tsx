import { useState } from "react";
import { peopleToAdd } from "../domain/direct.ts";
import { networkIdOf } from "../domain/inbox.ts";
import type { Chat, Person } from "../domain/types.ts";
import { Unseen } from "../source/source.ts";
import { Face } from "./bits.tsx";
import { Confirm } from "./Confirm.tsx";
import { placeName, useInbox, useSnapshot, useSource } from "./data.ts";
import { say } from "./notice.ts";
import { elsewhere } from "./requests.ts";
import { useUi } from "./state.ts";

/** Closes the dialog. */
const close = () => useUi.getState().set({ asking: undefined });

/** Closes once a change is made, and says so. One that Beeper took but that isn't seen yet hasn't failed. */
async function finish(change: Promise<void>, done: string): Promise<void> {
    const text = await change.then(
        () => done,
        (e: unknown) => {
            if (e instanceof Unseen) return e.message;
            throw e;
        },
    );
    close();
    say(text);
}

/** Asks before a chat is deleted, which for a group means leaving it. */
function DeleteChat({ chat }: { chat: Chat }) {
    const source = useSource();
    const { dir } = useInbox();
    const place = placeName(chat, dir);
    const request = chat.aside === "request";
    const network = dir.networks.get(networkIdOf(chat, dir.accounts) ?? "")?.name;
    return (
        <Confirm
            label="Delete chat"
            title={chat.group ? `Leave and delete ${chat.name}?` : `Delete the chat with ${chat.name}?`}
            action={chat.group ? "Leave and delete" : "Delete"}
            onClose={close}
            onConfirm={async () => {
                await finish(source.deleteChat(chat.id), `Deleted ${chat.name}`);
                if (useUi.getState().selected === chat.id) useUi.setState({ selected: undefined });
            }}
        >
            <p className="mt-2 text-sm text-soft">
                {chat.group
                    ? `You leave the group on ${place}, and the chat is deleted from your account there and in Beeper. The others keep it, and they can see that you left.`
                    : `The chat and its messages are deleted from your account on ${place} and in Beeper. The other person keeps their copy.`}{" "}
                This can't be undone.
            </p>
            {request && (
                <p className="mt-2 text-sm text-soft">
                    Deleting a request doesn&apos;t block anyone, so they may write again. {elsewhere(network)}
                </p>
            )}
        </Confirm>
    );
}

/** Asks before someone is taken out of a group. */
function TakeOut({ chat, person }: { chat: Chat; person: Person }) {
    const source = useSource();
    return (
        <Confirm
            label="Remove from group"
            title={`Remove ${person.name} from ${chat.name}?`}
            action="Remove"
            onClose={close}
            onConfirm={() => finish(source.setMember(chat.id, person.id, false), `Removed ${person.name}`)}
        >
            <p className="mt-2 text-sm text-soft">The group sees that you removed them.</p>
        </Confirm>
    );
}

/** Lets the person add someone they already know on this network. */
function AddSomeone({ chat }: { chat: Chat }) {
    const source = useSource();
    const { chats } = useSnapshot();
    const [query, setQuery] = useState("");
    const [picked, setPicked] = useState<Person>();
    const words = query.trim().toLocaleLowerCase();
    const options = peopleToAdd(chats, chat).filter((p) => p.name.toLocaleLowerCase().includes(words));
    return (
        <Confirm
            label="Add to group"
            title={`Add someone to ${chat.name}`}
            action={picked ? `Add ${picked.name}` : "Add"}
            danger={false}
            disabled={!picked}
            onClose={close}
            onConfirm={async () => {
                if (picked) await finish(source.setMember(chat.id, picked.id, true), `Added ${picked.name}`);
            }}
        >
            <p className="mt-1 text-sm text-soft">
                These are people from your other chats on {placeName(chat, useInbox().dir)}. The group sees that you
                added them.
            </p>
            <input
                // The dialog opens to search.
                autoFocus
                type="search"
                aria-label="Find a person"
                placeholder="Find a person"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="mt-3 h-9 shrink-0 rounded-lg border border-edge bg-transparent px-3 text-sm placeholder:text-soft"
            />
            <div role="radiogroup" aria-label="People" className="mt-2 min-h-24 flex-1 overflow-y-auto text-sm">
                {options.slice(0, 100).map((p) => (
                    <label
                        key={p.id}
                        className="flex min-h-11 items-center gap-3.5 rounded-lg px-2.5 py-1.5 hover:bg-hover"
                    >
                        <input
                            type="radio"
                            name="person"
                            checked={picked?.id === p.id}
                            onChange={() => setPicked(p)}
                            className="size-4 accent-accent"
                        />
                        <Face name={p.name} picture={p.picture} size={28} />
                        <span className="min-w-0 flex-1 truncate">{p.name}</span>
                    </label>
                ))}
                {options.length === 0 && <p className="py-6 text-center text-soft">Nobody with that name.</p>}
                {options.length > 100 && (
                    <p className="py-2 text-center text-xs text-soft">Type a name to see the others.</p>
                )}
            </div>
        </Confirm>
    );
}

/** The questions about a chat or a group. Shows nothing until one is asked. */
export function GroupDialogs() {
    const asking = useUi((s) => s.asking);
    const chat = useSnapshot().chats.find((c) => c.id === asking?.chatId);
    if (!asking || !chat) return null;
    if (asking.what === "delete") return <DeleteChat chat={chat} />;
    return asking.what === "add" ? <AddSomeone chat={chat} /> : <TakeOut chat={chat} person={asking.person} />;
}
