/**
 * @file Everything the interface knows about messaging. No Matrix or Beeper field names belong here. Times are in
 * milliseconds since 1970, and lengths of time in seconds.
 */

/** A messaging network, such as WhatsApp. */
export interface Network {
    id: string;
    name: string;
    /** Two letters shown in place of a logo. */
    short: string;
    /** Hue in degrees for the network's badge. */
    hue: number;
}

/** The id of Beeper itself, the network of chats between Beeper and other Matrix accounts that go through no bridge. */
export const BEEPER = "beeper";

/** One of the person's accounts on a network. */
export interface Account {
    id: string;
    networkId: string;
    label: string;
}

/** Where a message sent to this chat would go. Sending is allowed only when this is clear. */
export type Route =
    { state: "clear"; accountId: string } | { state: "unknown" } | { state: "conflict"; names: string[] };

/** Who is behind a member of a chat. Bots aren't shown as people. */
export type Role = "person" | "self" | "network bot" | "bridge bot";

/** A member of a chat. */
export interface Participant {
    id: string;
    name: string;
    role: Role;
    /** Where the source finds their picture. */
    picture?: string;
}

/** Kinds of formatting. `mention` names a person, and `p` and `h` are a paragraph and a heading. */
export type RichTag =
    | "b"
    | "i"
    | "u"
    | "s"
    | "code"
    | "pre"
    | "quote"
    | "ul"
    | "ol"
    | "li"
    | "p"
    | "h"
    | "br"
    | "hr"
    | "a"
    | "spoiler"
    | "mention";

/** Formatted text as plain data. It is never HTML. */
export type Rich =
    | string
    | {
          tag: RichTag;
          href?: string;
          /** Who a mention names. */
          person?: string;
          children: Rich[];
      };

/** Someone who is mentioned, by the id that their network knows. */
export interface Person {
    id: string;
    name: string;
}

/** How a file is shown and sent. */
export type MediaKind = "image" | "sticker" | "video" | "audio" | "voice" | "file";

/** What the network accepts for one kind of file. */
export interface FileRule {
    /** Types such as "image/png" or "image/*". */
    types: string[];
    caption: boolean;
    maxCaption?: number;
    maxBytes?: number;
    maxSeconds?: number;
}

/** What a network allows in a poll. A missing limit means it gives none. */
export interface PollRules {
    maxOptions?: number;
    /** How long one option may be. */
    maxLength?: number;
    /** Two options may read the same. */
    repeats?: true;
}

/** What the network allows. Anything not declared here is not offered. */
export interface Capabilities {
    reply?: boolean;
    /** The network has threads, and takes replies in them. */
    thread?: true;
    react?: boolean;
    /** The only reactions the network accepts. Undefined means any emoji. */
    reactions?: string[];
    edit?: boolean;
    /** How long after sending a message can still be edited. */
    editSeconds?: number;
    delete?: boolean;
    /** How long after sending a message can still be deleted for everyone. */
    deleteSeconds?: number;
    /** What `gif` says is for short silent loops, whether a video or a picture. */
    files?: Partial<Record<MediaKind | "gif", FileRule>>;
    formatting?: RichTag[];
    /** Undefined where the network has no polls. */
    polls?: PollRules;
    location?: boolean;
    maxTextLength?: number;
    /** How a message request is accepted. A reply always does it, and some networks have a button. */
    requests?: { button: boolean };
    /** Undefined where the person can't change it. Without a list, any time will do. */
    timers?: { from: ChatTimer["from"][]; seconds?: number[] };
    /** What the person can change about a group. Undefined for other chats, and where there is nothing. */
    group?: GroupRules;
    /** The network deletes the chat for the person when asked. In a group they leave it first. */
    deleteChat?: true;
}

/** Changes to a group that everyone in it sees. */
export interface GroupRules {
    name?: true;
    about?: true;
    add?: true;
    remove?: true;
}

/** A place on the map, in degrees. */
export interface Spot {
    lat: number;
    long: number;
}

/** When messages disappear: this long after they were sent or read. */
export interface ChatTimer {
    seconds: number;
    from: "sending" | "reading";
}

/** Why a chat is kept apart from the others: the person hasn't accepted it, or a rule hides it. */
export type Aside = "request" | "hidden";

/** One chat on one network. */
export interface Chat {
    id: string;
    name: string;
    /** Where the source finds the chat's picture. */
    picture?: string;
    group: boolean;
    route: Route;
    participants: Participant[];
    capabilities: Capabilities;
    /** Lower comes first. Undefined means not pinned. */
    pinOrder?: number;
    archived: boolean;
    lowPriority: boolean;
    /** Kept out of the inbox: a message request, or a network or server the person hid. */
    aside?: Aside;
    muted: boolean;
    /** Out of the inbox until then. Set in Beeper. */
    snoozedUntil?: number;
    unread: number;
    markedUnread: boolean;
    mentions: number;
    /** When something was last said or reacted to. A chat the person started counts from then. Zero if nothing is known, which lists the chat last. */
    lastActivity: number;
    /** The newest message, not counting reactions. Undefined while that isn't known yet. */
    lastMessage?: { at: number; mine: boolean } | "none";
    preview: string;
    /** Only while `preview` shows one of the person's own messages. */
    progress?: Progress;
    /** What the chat is for, in the words of whoever set it. */
    about?: string;
    /** Applies to new messages. */
    timer?: ChatTimer;
}

/** Several chats shown as one. It never holds messages of its own. */
export interface MergedChat {
    id: string;
    name: string;
    picture?: string;
    chatIds: string[];
    snoozedUntil?: number;
    /** Its form is unfamiliar, so it can't be changed here. */
    fixed?: true;
}

/** A named set of chats the person made in Beeper. */
export interface Label {
    id: string;
    name: string;
    /** Which of Beeper's colours it has. */
    colour?: number;
    /** Merged chats count as one. */
    chatIds: string[];
}

/** Something the person asked Beeper to bring up again. */
export interface Reminder {
    chatId: string;
    messageId: string;
    at: number;
}

/** A file in a message. */
export interface Media {
    kind: MediaKind;
    name: string;
    mime: string;
    bytes?: number;
    width?: number;
    height?: number;
    seconds?: number;
    /** Loudness over a voice message, from 0 to 1. */
    levels?: number[];
    /** A short silent clip that plays by itself. */
    loops?: boolean;
    /** A smaller picture can be loaded in place of the whole file. */
    preview?: boolean;
    /** That one is large enough to look as good in a chat. */
    sharp?: boolean;
    caption?: string;
    rich?: Rich[];
}

/** A smaller JPEG that goes along with a picture or video. */
export interface Small {
    width: number;
    height: number;
    bytes: number;
}

/** One answer to choose in a poll, with how many chose it. */
export interface PollOption {
    id: string;
    text: string;
    count: number;
    mine: boolean;
}

/** A poll, with the votes counted so far. */
export interface Poll {
    kind: "poll";
    question: string;
    options: PollOption[];
    /** How many options one person can choose. */
    most: number;
    /** How many people voted, as far as this browser has read. */
    voters: number;
    /** Nobody sees the count until the poll ends. */
    secret?: true;
    ended?: true;
    /** The network turned down the person's newest vote. */
    refused?: true;
}

/** What a message holds, by kind. */
export type Body =
    | { kind: "text"; text: string; rich?: Rich[] }
    | Media
    | { kind: "notice"; text: string }
    | { kind: "call"; video: boolean }
    | Poll
    | { kind: "location"; text: string; rich?: Rich[]; at?: Spot }
    | { kind: "deleted"; expired?: true }
    | { kind: "locked"; reason: string }
    /** `text` is what the sender's app wrote for apps that can't show it. */
    | { kind: "unsupported"; what: string; text?: string };

/**
 * How far one of the person's own messages has come.
 * - waiting: hasn't left this browser yet
 * - sending: on its way to Beeper, or from there to the network
 * - accepted: Beeper has it, and the network hasn't confirmed it
 * - sent: the network has it
 * - delivered: it reached someone's device
 * - failed: it didn't arrive, as far as anyone reported
 * - unknown: we cannot tell whether it went out, so the person decides what to do
 */
export type Delivery = "waiting" | "sending" | "accepted" | "sent" | "delivered" | "failed" | "unknown";

/** How far the message that the list shows of a chat has come. */
export interface Progress {
    /** The id of the message. */
    id: string;
    delivery: Delivery;
    /** Who has read it, by name. */
    seen?: string[];
}

/** One emoji under a message, and who added it. */
export interface Reaction {
    /** What to send to add the same one. */
    key: string;
    /** What to show. */
    label: string;
    count: number;
    mine: boolean;
    /** Who added it. */
    by?: string[];
}

/** What a link leads to, as the sender's app saw it. */
export interface LinkInfo {
    href: string;
    title: string;
    about?: string;
    /** Which picture of the message to load for it. */
    picture?: number;
}

/** A message as the app shows it, whichever network it came from. */
export interface Message {
    id: string;
    chatId: string;
    senderId: string;
    senderName: string;
    senderPicture?: string;
    mine: boolean;
    at: number;
    body: Body;
    edited?: boolean;
    /** Its author changed it again, but that edit is still locked. */
    outdated?: true;
    /** It came unencrypted in an encrypted chat, so nothing proves who wrote it. */
    unencrypted?: true;
    /** The network deletes it later. The time is known only when it runs from sending. */
    disappears?: { at?: number };
    replyTo?: { id: string; senderName: string; text: string };
    /** The message that started the thread this one is in. */
    thread?: string;
    /** Something that happened in the chat, rather than something anyone wrote. */
    change?: true;
    reactions?: Reaction[];
    links?: LinkInfo[];
    /** Who has read this message of the person's, by name. */
    seen?: string[];
    delivery?: Delivery;
    /** Why it wasn't sent, in words for the person. */
    problem?: string;
    /** Set while this browser still holds the message, or an edit to it, so it can be tried again or dropped. */
    queuedId?: string;
}
