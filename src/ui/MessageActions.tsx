/** @file What the person can do to a message: the bar beside it and its menu. */

import { Menu } from "@base-ui/react/menu";
import { Popover } from "@base-ui/react/popover";
import {
    Bookmark,
    BookmarkMinus,
    Copy,
    CornerUpLeft,
    Download,
    Ellipsis,
    Eye,
    Forward,
    Pencil,
    SmilePlus,
    Trash2,
} from "lucide-react";
import { useState } from "react";
import { canMark } from "../domain/bookmarks.ts";
import { whyNoEdit, type Allowed } from "../domain/allowed.ts";
import { bodyText } from "../domain/preview.ts";
import type { Message } from "../domain/types.ts";
import { placeName, useInbox, useMarked, useSnapshot, useSource } from "./data.ts";
import { EmojiPicker } from "./Emoji.tsx";
import { download } from "./files.ts";
import { canForward } from "./forwarding.ts";
import { bookmark, copyable, hasItems, infoLabel, react, startEdit, startReply } from "./messageTools.ts";
import { QuickReactions } from "./QuickReactions.tsx";
import { useUi } from "./state.ts";
import { useTouch } from "./touch.ts";
import { MenuPanel, PopoverPanel } from "./Panel.tsx";

/** The choices in the menu of a message, the same from its button and from a right click. */
export function MessageItems({
    convo,
    m,
    place,
    can,
}: {
    convo: string;
    m: Message;
    /** Said in a merged chat, where the network isn't clear from the message itself. */
    place: string | undefined;
    can: Allowed;
}) {
    const source = useSource();
    const text = copyable(m);
    const info = infoLabel(m);
    const media = "mime" in m.body ? m.body : undefined;
    const { chats, changes } = useSnapshot();
    const marked = useMarked(m);
    const { dir } = useInbox();
    const chat = chats.find((c) => c.id === m.chatId);
    const noEdit = chat && changes === "on" && !can.edit ? whyNoEdit(m, chat, placeName(chat, dir)) : undefined;
    const touch = useTouch();
    return (
        <>
            {touch && can.react && <QuickReactions m={m} />}
            {place && (
                <p className="max-w-60 truncate px-2 py-1 text-xs text-soft" title={place}>
                    {m.mine ? "Sent through" : "From"} {place}
                </p>
            )}
            {can.reply && (
                <Menu.Item className="pick menu-item" onClick={() => startReply(convo, m)}>
                    <CornerUpLeft size={15} /> Reply
                </Menu.Item>
            )}
            {text && (
                <Menu.Item className="pick menu-item" onClick={() => void navigator.clipboard.writeText(text)}>
                    <Copy size={15} /> Copy text
                </Menu.Item>
            )}
            {changes === "on" && canForward(m) && (
                <Menu.Item className="pick menu-item" onClick={() => useUi.setState({ forwarding: m })}>
                    <Forward size={15} /> Forward
                </Menu.Item>
            )}
            {media && (
                <Menu.Item className="pick menu-item" onClick={() => download(source, m, media)}>
                    <Download size={15} /> Save file
                </Menu.Item>
            )}
            {source.bookmarks.list && canMark(m) && (
                <Menu.Item className="pick menu-item" onClick={() => bookmark(source, m, !marked)}>
                    {marked ? <BookmarkMinus size={15} /> : <Bookmark size={15} />}
                    {marked ? "Remove bookmark" : "Bookmark"}
                </Menu.Item>
            )}
            {info && (
                <Menu.Item className="pick menu-item" onClick={() => useUi.setState({ about: m })}>
                    <Eye size={15} /> {info}
                </Menu.Item>
            )}
            {can.edit && (
                <Menu.Item className="pick menu-item" onClick={() => startEdit(convo, m)}>
                    <Pencil size={15} /> Edit
                </Menu.Item>
            )}
            {noEdit && (
                <Menu.Item disabled className="menu-item text-soft">
                    <Pencil size={15} className="shrink-0" />
                    <span>
                        <span className="block">Edit</span>
                        <span className="block text-xs">{noEdit}</span>
                    </span>
                </Menu.Item>
            )}
            {can.remove && (
                <Menu.Item className="pick menu-item text-danger" onClick={() => useUi.setState({ removing: m })}>
                    <Trash2 size={15} /> Delete for everyone
                </Menu.Item>
            )}
        </>
    );
}

/** The buttons beside the message that the pointer or the keyboard is on. */
export function Toolbar({
    convo,
    m,
    place,
    can,
    reactions,
    onHold,
}: {
    convo: string;
    m: Message;
    place: string | undefined;
    can: Allowed;
    reactions: string[] | undefined;
    /** Keeps the bar in place while one of its menus is open. */
    onHold: (held: boolean) => void;
}) {
    const source = useSource();
    const [picking, setPicking] = useState(false);
    const about = `${m.senderName}: ${bodyText(m.body).slice(0, 60)}`;
    return (
        <>
            {can.react && (
                <Popover.Root
                    open={picking}
                    onOpenChange={(open) => {
                        setPicking(open);
                        onHold(open);
                    }}
                >
                    <Popover.Trigger className="icon-btn" aria-label={`React to ${about}`} title="React">
                        <SmilePlus size={16} />
                    </Popover.Trigger>
                    <PopoverPanel label="Choose a reaction" side="top" sideOffset={6}>
                        <EmojiPicker
                            only={reactions}
                            onPick={(k) => {
                                react(source, m, k, true);
                                setPicking(false);
                                onHold(false);
                            }}
                        />
                    </PopoverPanel>
                </Popover.Root>
            )}
            {can.reply && (
                <button
                    type="button"
                    aria-label={`Reply to ${about}`}
                    title="Reply"
                    onClick={() => startReply(convo, m)}
                    className="icon-btn"
                >
                    <CornerUpLeft size={16} />
                </button>
            )}
            {can.edit && (
                <button
                    type="button"
                    aria-label={`Edit ${about}`}
                    title="Edit"
                    onClick={() => startEdit(convo, m)}
                    className="icon-btn"
                >
                    <Pencil size={16} />
                </button>
            )}
            {hasItems(m, can) && (
                <Menu.Root onOpenChange={onHold}>
                    <Menu.Trigger
                        className="icon-btn"
                        aria-label={`More for ${about}`}
                        title={place ? `More. ${m.mine ? "Sent through" : "From"} ${place}` : "More"}
                    >
                        <Ellipsis size={16} />
                    </Menu.Trigger>
                    <MenuPanel side="top" sideOffset={6}>
                        <MessageItems convo={convo} m={m} place={place} can={can} />
                    </MenuPanel>
                </Menu.Root>
            )}
        </>
    );
}
