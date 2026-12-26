import { Menu } from "@base-ui/react/menu";
import { Popover } from "@base-ui/react/popover";
import { Copy, CornerUpLeft, Download, Ellipsis, Eye, Forward, Pencil, SmilePlus, Trash2 } from "lucide-react";
import { useState } from "react";
import { whyNoEdit, type Allowed } from "../domain/allowed.ts";
import { bodyText } from "../domain/preview.ts";
import type { Message } from "../domain/types.ts";
import { placeName, useInbox, useSnapshot, useSource } from "./data.ts";
import { EmojiPicker } from "./Emoji.tsx";
import { download } from "./files.ts";
import { canForward } from "./forwarding.ts";
import { copyable, hasItems, infoLabel, react, startEdit, startReply } from "./messageTools.ts";
import { useUi } from "./state.ts";

/** The same choices for the button and for a right click. */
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
    const { dir } = useInbox();
    const chat = chats.find((c) => c.id === m.chatId);
    const noEdit = chat && changes === "on" && !can.edit ? whyNoEdit(m, chat, placeName(chat, dir)) : undefined;
    return (
        <>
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

/** Shown beside the message the pointer or the keyboard is on. */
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
                    <Popover.Portal>
                        <Popover.Positioner side="top" sideOffset={6} className="z-50 outline-none">
                            <Popover.Popup aria-label="Choose a reaction" className="menu min-w-0! p-0!">
                                <EmojiPicker
                                    only={reactions}
                                    onPick={(k) => {
                                        react(source, m, k, true);
                                        setPicking(false);
                                        onHold(false);
                                    }}
                                />
                            </Popover.Popup>
                        </Popover.Positioner>
                    </Popover.Portal>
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
                    <Menu.Portal>
                        <Menu.Positioner side="top" sideOffset={6} className="z-50 outline-none">
                            <Menu.Popup className="menu">
                                <MessageItems convo={convo} m={m} place={place} can={can} />
                            </Menu.Popup>
                        </Menu.Positioner>
                    </Menu.Portal>
                </Menu.Root>
            )}
        </>
    );
}
