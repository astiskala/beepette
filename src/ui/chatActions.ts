/** @file The list of what can be done to a chat, which the menus, the palette, the letter keys and the swipes share. */

import {
    Archive,
    ArchiveRestore,
    ArrowDownToLine,
    ArrowLeft,
    ArrowRight,
    Bell,
    BellOff,
    CalendarSearch,
    Mail,
    MailOpen,
    Pencil,
    Pin,
    PinOff,
    Search,
    Tag,
    Trash2,
    type LucideIcon,
} from "lucide-react";
import { isUnread, type Conversation } from "../domain/inbox.ts";
import { canEditGroup } from "../domain/allowed.ts";
import type { Chat } from "../domain/types.ts";
import type { Source } from "../source/source.ts";
import { archive, movePin, neighbour, toggleLow, toggleMute, togglePin, toggleUnread } from "./actions.ts";
import { mergeActions } from "./merging.ts";
import { useUi } from "./state.ts";

/** Something that can be done to a chat, with how it looks in a menu. */
export interface ChatAction {
    id: string;
    icon: LucideIcon;
    label: string;
    /** The label in a word or two, for where there is little room. */
    short?: string;
    /** The letter that does the same to the open chat. */
    key?: string;
    /** It can't be undone, so it stands out. */
    danger?: true;
    run: () => void;
}

/** Asks for a day to see in the open chat. It changes nothing, so it is there when changes aren't. */
export const DATE_ACTION: ChatAction = {
    id: "date",
    icon: CalendarSearch,
    label: "Go to a date",
    key: "G",
    run: () => useUi.setState({ dialog: "date" }),
};

/** Searches one chat, which needn't be open and stays unread. */
export const searchAction = (c: Conversation): ChatAction => ({
    id: "search",
    icon: Search,
    label: "Search this chat",
    run: () => useUi.setState({ dialog: "search", search: { query: "", here: true, chat: c.id } }),
});

/** Everything for the open chat. Without `can`, only what changes nothing. */
export const openActions = (source: Source, c: Conversation, order: Conversation[], can: boolean): ChatAction[] => [
    searchAction(c),
    DATE_ACTION,
    ...(can ? chatActions(source, c, order) : []),
];

/** Opens the choice of labels, if the person has any. */
const labelActions = (source: Source, c: Conversation): ChatAction[] =>
    source.snapshot().labels?.length
        ? [
              {
                  id: "labels",
                  icon: Tag,
                  label: "Labels",
                  run: () => useUi.setState({ asking: { what: "labels", chatId: c.id } }),
              },
          ]
        : [];

/** Opens the form for a group's name and description, if they can be changed. */
const editActions = (chat: Chat | undefined): ChatAction[] =>
    chat && canEditGroup(chat)
        ? [
              {
                  id: "edit",
                  icon: Pencil,
                  label: "Edit group",
                  run: () => useUi.setState({ asking: { what: "edit", chatId: chat.id } }),
              },
          ]
        : [];

/** Asks whether to delete a chat, if its network can. */
const deleteActions = (chat: Chat | undefined): ChatAction[] =>
    chat?.capabilities.deleteChat && chat.route.state === "clear"
        ? [
              {
                  id: "delete",
                  icon: Trash2,
                  label: chat.group ? "Leave and delete" : "Delete chat",
                  danger: true,
                  run: () => useUi.setState({ asking: { what: "delete", chatId: chat.id } }),
              },
          ]
        : [];

/** Moves a pinned chat among the others, where there is room to. */
function pinMoves(source: Source, c: Conversation, order: Conversation[]): ChatAction[] {
    const pins = order.filter((x) => x.pinOrder !== undefined);
    const at = pins.findIndex((x) => x.id === c.id);
    if (at < 0) return [];
    const earlier = {
        id: "pin-earlier",
        icon: ArrowLeft,
        label: "Move pin earlier",
        run: () => movePin(source, pins, c, at - 1),
    };
    const later = {
        id: "pin-later",
        icon: ArrowRight,
        label: "Move pin later",
        run: () => movePin(source, pins, c, at + 1),
    };
    return [...(at > 0 ? [earlier] : []), ...(at < pins.length - 1 ? [later] : [])];
}

/** What can be done to a chat, for its menus, the palette and the letter keys alike. */
export function chatActions(source: Source, c: Conversation, order: Conversation[]): ChatAction[] {
    const pinned = c.pinOrder !== undefined;
    const unread = isUnread(c);
    // A merged chat would be left with a hole in it.
    const only = c.merged ? undefined : c.chats[0];
    return [
        {
            id: "archive",
            icon: c.archived ? ArchiveRestore : Archive,
            label: c.archived ? "Move to inbox" : "Archive",
            short: c.archived ? "Inbox" : "Archive",
            key: "E",
            run: () => archive(source, c, neighbour(order, c.id)),
        },
        {
            id: "pin",
            icon: pinned ? PinOff : Pin,
            label: pinned ? "Unpin" : "Pin",
            key: "P",
            run: () => togglePin(source, c),
        },
        ...pinMoves(source, c, order),
        {
            id: "unread",
            icon: unread ? MailOpen : Mail,
            label: unread ? "Mark as read" : "Mark as unread",
            short: unread ? "Read" : "Unread",
            key: "U",
            run: () => toggleUnread(source, c),
        },
        {
            id: "mute",
            icon: c.muted ? Bell : BellOff,
            label: c.muted ? "Unmute" : "Mute",
            key: "M",
            run: () => toggleMute(source, c),
        },
        {
            id: "low",
            icon: ArrowDownToLine,
            label: c.lowPriority ? "Remove from low priority" : "Move to low priority",
            key: "L",
            run: () => toggleLow(source, c),
        },
        ...labelActions(source, c),
        ...editActions(only),
        ...mergeActions(source, c),
        ...deleteActions(only),
    ];
}

/** What swiping a chat to the left and to the right does. */
export function swipeActions(source: Source, c: Conversation, order: Conversation[]) {
    const actions = chatActions(source, c, order);
    return { left: actions.find((a) => a.id === "archive"), right: actions.find((a) => a.id === "unread") };
}
