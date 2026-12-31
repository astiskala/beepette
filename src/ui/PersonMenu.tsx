import { Menu } from "@base-ui/react/menu";
import { MessageCircle, MessageCirclePlus, UserMinus } from "lucide-react";
import type { ReactNode } from "react";
import { canStart, directWith, personIn } from "../domain/direct.ts";
import { Face } from "./bits.tsx";
import { openDirect, startDirect } from "./actions.ts";
import { placeName, useInbox, useSnapshot, useSource } from "./data.ts";
import { useUi } from "./state.ts";
import { MenuPanel } from "./Panel.tsx";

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
    if (!from || !person || (!old && (changes !== "on" || !canStart(from)))) {
        return <span className={className}>{children}</span>;
    }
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
            <MenuPanel align="start" sideOffset={4} className="max-w-72">
                <div className="flex items-center gap-2.5 px-2 pt-1.5 pb-2">
                    <Face name={person.name} picture={person.picture} size={36} />
                    <span className="min-w-0">
                        <span className="block truncate text-sm font-medium">{person.name}</span>
                        <span className="block truncate text-xs text-soft">{place}</span>
                    </span>
                </div>
                {old ? (
                    <Menu.Item className="pick menu-item" onClick={() => openDirect(source, all, old.id)}>
                        <MessageCircle size={15} /> Open your chat
                    </Menu.Item>
                ) : (
                    <Menu.Item
                        className="pick menu-item"
                        onClick={() => void startDirect(source, all, from, personId, person.name)}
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
            </MenuPanel>
        </Menu.Root>
    );
}
