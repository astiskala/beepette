import { Menu } from "@base-ui/react/menu";
import { MessageCircle, MessageCirclePlus, UserMinus } from "lucide-react";
import type { ReactNode } from "react";
import { directWith, personIn } from "../domain/direct.ts";
import type { Chat } from "../domain/types.ts";
import type { Conversation } from "../domain/inbox.ts";
import type { Source } from "../source/source.ts";
import { Face } from "./bits.tsx";
import { open } from "./actions.ts";
import { placeName, useInbox, useSnapshot, useSource } from "./data.ts";
import { useUi } from "./state.ts";
import { say, withReason } from "./notice.ts";

/** Shows a chat, or the merged chat it is part of. */
function show(source: Source, all: Conversation[], chatId: string): void {
    const c = all.find((x) => x.chats.some((chat) => chat.id === chatId));
    if (c) open(source, c);
    // One that was just made is drawn a moment later.
    else useUi.getState().set({ selected: chatId });
}

/** Opens a chat with someone from a group, unless the person has gone elsewhere meanwhile. */
async function start(source: Source, all: Conversation[], from: Chat, personId: string, name: string) {
    const { selected } = useUi.getState();
    say(`Starting a chat with ${name}`);
    try {
        const id = await source.startChat(from.id, personId);
        // The person may have gone on to something else meanwhile.
        if (useUi.getState().selected !== selected) say(`The chat with ${name} is ready.`);
        else {
            show(source, all, id);
            useUi.setState({ toast: undefined });
        }
    } catch (e) {
        say(withReason(`Couldn't start a chat with ${name}.`, e));
    }
}

/** A name or a face in a group that leads to the chat with only that person. Elsewhere it is only drawn. */
export function PersonMenu({
    chatId,
    personId,
    className,
    pointerOnly = false,
    children,
}: {
    chatId: string;
    personId: string;
    className: string;
    /** For a second way to the same menu, which the keyboard needn't stop at. */
    pointerOnly?: boolean;
    children: ReactNode;
}) {
    const source = useSource();
    const { all, dir } = useInbox();
    const { chats, changes } = useSnapshot();
    const from = chats.find((c) => c.id === chatId);
    const person = personIn(from, personId);
    const old = from && person && directWith(chats, from, personId);
    if (!from || !person || (!old && changes !== "on")) return <span className={className}>{children}</span>;
    const place = placeName(from, dir);
    return (
        <Menu.Root>
            <Menu.Trigger
                className={`${className} cursor-pointer hover:underline`}
                {...(pointerOnly ? { tabIndex: -1 } : {})}
            >
                {children}
                {pointerOnly && <span className="sr-only">Chat with {person.name}</span>}
            </Menu.Trigger>
            <Menu.Portal>
                <Menu.Positioner align="start" sideOffset={4} className="z-50 outline-none">
                    <Menu.Popup className="menu max-w-72">
                        <div className="flex items-center gap-2.5 px-2 pt-1.5 pb-2">
                            <Face name={person.name} picture={person.picture} size={36} />
                            <span className="min-w-0">
                                <span className="block truncate text-sm font-medium">{person.name}</span>
                                <span className="block truncate text-xs text-soft">{place}</span>
                            </span>
                        </div>
                        {old ? (
                            <Menu.Item className="pick menu-item" onClick={() => show(source, all, old.id)}>
                                <MessageCircle size={15} /> Open your chat
                            </Menu.Item>
                        ) : (
                            <Menu.Item
                                className="pick menu-item"
                                onClick={() => void start(source, all, from, personId, person.name)}
                            >
                                <MessageCirclePlus size={15} className="shrink-0" />
                                <span>
                                    <span className="block">Start a chat</span>
                                    <span className="block text-xs text-soft">They see nothing until you write</span>
                                </span>
                            </Menu.Item>
                        )}
                        {changes === "on" && from.capabilities.group?.remove && (
                            <Menu.Item
                                className="pick menu-item text-danger"
                                onClick={() => useUi.setState({ asking: { what: "take out", chatId, person } })}
                            >
                                <UserMinus size={15} /> Remove from group
                            </Menu.Item>
                        )}
                    </Menu.Popup>
                </Menu.Positioner>
            </Menu.Portal>
        </Menu.Root>
    );
}
