/**
 * @file The interface between messaging and the screen. The live source in src/matrix and the demo in src/demo both
 * implement it, and src/ui knows nothing else about either.
 */

import type { ActivityRequest, Collected } from "../domain/activity.ts";
import type { Entry, Narrow } from "../domain/findable.ts";
import type { GroupLimits, Reachable, Ways } from "../domain/newChats.ts";
import type { Unsent } from "../domain/unsent.ts";
import type {
    Account,
    Chat,
    ChatTimer,
    Label,
    Media,
    MergedChat,
    Message,
    Network,
    Person,
    Reminder,
    Rich,
    Small,
    Spot,
} from "../domain/types.ts";

/**
 * Whether the person can send and change things. The interface hides or explains anything they can't do yet.
 * - starting: not known yet
 * - unverified: this browser must be verified first
 * - ended: for good, because Beeper signed this browser out or the page is about to start again
 */
export type Changes = "on" | "starting" | "unverified" | "ended";

/** Whether the account has verified this browser. Undefined while that isn't known. */
export const isVerified = (changes: Changes): boolean | undefined =>
    changes === "on" || (changes === "unverified" ? false : undefined);

/** The settings of a chat that the person can change from the list. */
export type Organise = Partial<Pick<Chat, "archived" | "lowPriority" | "markedUnread" | "muted">> & {
    pinned?: boolean;
};

/** A message that is ready to send, before it has a place in the queue. */
export interface Draft {
    /** What the person typed. With a file, its caption. */
    text: string;
    /** The same text with its formatting, if it has any. */
    rich?: Rich[];
    replyTo?: Message;
    /** Puts it in the thread that the first message started. `last` is the id of the newest one there. */
    thread?: { first: Message; last: string };
    /** Replaces this message instead of sending a new one. */
    edits?: Message;
    /** Makes it a poll that asks the text. */
    poll?: { options: string[]; most: number };
    /** Makes it a location. The text goes with it. */
    spot?: Spot;
    file?: { info: Media; data: Blob; small?: Small & { data: Blob } };
}

/** How the connection to Beeper is doing. */
export interface Status {
    kind: "live" | "connecting" | "offline";
    text: string;
    /** This browser can't save. */
    trouble?: true;
    /** While connecting: Beeper answers, and messages are on their way. */
    syncing?: true;
    /** While offline: it doesn't try again by itself. */
    stuck?: true;
    /** While there is no live connection: when there last was one on this page. */
    last?: number;
}

/** Everything the list needs at one moment. It is replaced as a whole, never changed in place. */
export interface Snapshot {
    networks: Network[];
    accounts: Account[];
    chats: Chat[];
    merged: MergedChat[];
    /** Made in Beeper. Here only their chats can be changed. */
    labels?: Label[];
    /** Set in Beeper. Beepette only shows them. */
    reminders?: Reminder[];
    /** Older reminders exist that couldn't be read yet. */
    remindersMissing?: boolean;
    /** How many merged chats the person's plan allows. Missing if there is no limit, or it isn't known yet. */
    maxMerged?: number | undefined;
    /** How many messages wait here, or couldn't be sent. */
    unsent?: number | undefined;
    /** The messages that haven't arrived, as the outbox lists them. One that only just left isn't among them yet. */
    outbox?: Unsent[] | undefined;
    changes: Changes;
    /** The account's chats have never reached this browser, so an empty list says nothing about them. */
    first?: true | undefined;
    status: Status;
}

/** The messages of one chat that are loaded so far. */
export interface MessagePage {
    /** How many messages of others came after the last one the person read. Missing if none did, or it is not known. */
    unread?: number;
    messages: Message[];
    hasOlder: boolean;
    loading: boolean;
    /** The last attempt to load older messages failed. */
    failed?: boolean;
    /** Messages deleted since, which may not be loaded. Copies of them have to go too. */
    gone?: string[];
    /** The names of the people writing something now. */
    typing?: string[];
}

/** The answer to a search, and how much of the past it covers. */
export interface Found {
    /** Newest first. */
    hits: Entry[];
    /** There are more than these. */
    more: boolean;
    /** How many messages were searched. */
    count: number;
    /** For a search in some chats: everything they hold since then was searched. Missing when that isn't known. */
    since?: number;
    /** For a search in some chats: everything they ever held was searched. */
    whole: boolean;
    /** How many messages can't be read yet, so weren't searched. */
    locked?: number;
    /** The person cleared the index, so there was nothing to search. */
    cleared?: boolean;
}

/** The messages that mention the person or answer theirs, and how much of the past they are from. */
export interface Activity extends Collected {
    /** Everything these chats ever held was looked through. */
    whole: boolean;
    /** How many messages can't be read yet, so weren't looked through. */
    locked: number;
    /** How many chats still have to be read again, for a rebuild or because earlier versions didn't keep what this needs. */
    pending: number;
    /** In how many chats threads may be missing, because earlier versions didn't keep which thread a message is in. */
    unsorted: number;
    /** The person cleared the index, so there was nothing to look through. */
    cleared?: boolean;
}

/** What the search index holds, and what is being done with it. */
export interface Coverage {
    /** How many messages can be found. */
    count: number;
    /** When the oldest of them was sent. */
    since?: number;
    /** How many messages can't be read yet, so can't be found. */
    locked: number;
    /** About how much space it takes in this browser, if that is known. */
    bytes?: number;
    /** The person cleared it. It stays empty until they rebuild it. */
    cleared: boolean;
    /** How many of the chats that are being read for it are done. */
    progress?: { done: number; total: number };
    /** A rebuild was interrupted. It goes on by itself after a reload or once there is a connection. */
    unfinished: boolean;
}

/** The index that search looks through. Nothing here touches anything else that is saved. */
export interface SearchCare {
    /** Collects the messages that mention the person or answer theirs. Nothing is marked as read by it. */
    activity(request: ActivityRequest): Promise<Activity>;
    /** Calls back when the index was told of something new. Returns a way to stop that. */
    watch(listener: () => void): () => void;
    /** Tells what the index holds now. */
    coverage(): Promise<Coverage>;
    /**
     * Reads the messages for it afresh, as far back as it reached before. Resolves when that is done or was stopped, and
     * rejects if it was interrupted.
     */
    rebuild(): Promise<void>;
    /** Stops reading. What was read stays. */
    stop(): Promise<void>;
    /** Deletes everything it holds from this browser. */
    clear(): Promise<void>;
}

/** Beeper accepted a change, but this browser hasn't seen it come back. It is neither done nor failed. */
export class Unseen extends Error {
    constructor() {
        super("Beeper saved this change, but it isn't here yet. It should show up by itself.");
    }
}

/** A file turned out bigger than was asked for. */
export class TooBig extends Error {
    constructor() {
        super("This file is bigger than expected.");
    }
}

/** A new name or description for a group. What is left out stays as it is. */
export interface GroupChange {
    name?: string;
    about?: string;
}

/** How much of a file to take in at most, and when to stop. */
export interface Within {
    limit?: number | undefined;
    signal?: AbortSignal;
}

/** A message's file, the smaller picture that stands for it, or the picture of one of its links. */
export type Part = "file" | "preview" | { link: number };

/** What became of a new group. */
export type MadeGroup =
    /** `missing` names those the network left out. The chat may take a while longer to show up. */
    | { kind: "made"; chatId: string; shown: boolean; missing: string[] }
    /** The network turned it down, so it can be changed and tried again. */
    | { kind: "refused"; reason: string }
    /** The answer was lost. The group may be there, so trying again could make a second one. */
    | { kind: "unknown" };

/** One of the person's accounts where new chats can be started, with what its network allows. */
export interface Starter {
    accountId: string;
    /** Left out when the network doesn't take new direct chats this way. */
    ways?: Ways;
    /** Left out when the network doesn't take new groups this way. */
    group?: GroupLimits;
    /** The account's contacts and the people in its chats. `complete` is false when the contacts couldn't be read. */
    people(): Promise<{ people: Reachable[]; complete: boolean }>;
    /** Asks the network for whoever these words name. It learns what was typed. */
    find(typed: string): Promise<Reachable[]>;
    /** Opens the direct chat with someone, and makes it if there is none yet. Resolves with its id once it shows. */
    start(person: Reachable): Promise<string>;
    /** Makes a group with these people, who may be notified. */
    create(name: string, people: Reachable[]): Promise<MadeGroup>;
}

/** Feeds the interface. Snapshots and pages keep their identity until they change. */
export interface Source {
    /** Calls back after every change. Returns a way to stop. */
    subscribe(listener: () => void): () => void;
    /** Everything the list needs, as it is now. */
    snapshot(): Snapshot;
    /** The messages of one chat, not a merged one, that are loaded so far. */
    page(chatId: string): MessagePage;
    /** Loads the messages before those of the page. A failure shows in the page instead of rejecting. */
    loadOlder(chatId: string): Promise<void>;
    /**
     * Changes a chat's settings. Shows at once. Rejects, and shows the old state again, if the change couldn't be
     * saved.
     */
    organise(chatId: string, change: Organise): Promise<void>;
    /**
     * Puts a message in the queue. The chat is fixed here and never changes afterwards. Throws if nothing can be
     * written there now, so that the draft stays.
     */
    send(chatId: string, draft: Draft): void;
    /** Tries a queued message again that failed or whose outcome is unknown. */
    retry(chatId: string, queuedId: string): void;
    /** Drops a queued message, unless it is on its way. */
    discard(chatId: string, queuedId: string): void;
    /** Adds or takes back the person's own reaction. Rejects if it couldn't be saved. */
    react(chatId: string, messageId: string, key: string, on: boolean): Promise<void>;
    /** Replaces the person's vote with these options. None takes it back. Rejects if it couldn't be saved. */
    vote(chatId: string, messageId: string, answers: string[]): Promise<void>;
    /** Accepts a message request, which the network may tell the other person. */
    accept(chatId: string): Promise<void>;
    /** Sets when new messages disappear, for everyone in the chat. None makes them stay. */
    setTimer(chatId: string, timer: ChatTimer | undefined): Promise<void>;
    /** Changes a group for everyone in it. Rejects if the network turns it down. */
    editGroup(chatId: string, change: GroupChange): Promise<void>;
    /** Adds someone to a group or takes them out, which the group sees. */
    setMember(chatId: string, personId: string, inside: boolean): Promise<void>;
    /** Deletes a chat for the person, for good. They leave it first if it is a group. The others keep it. */
    deleteChat(chatId: string): Promise<void>;
    /**
     * Opens the chat with one person of a group, or starts it. They hear nothing until something is sent. Resolves with
     * its id once it can be shown.
     */
    startChat(chatId: string, personId: string): Promise<string>;
    /** The accounts where new chats can be started, as their networks say now. Asking changes nothing. */
    starters(): Promise<Starter[]>;
    /** Tells the others in a chat that the person is typing, or has stopped. Nothing depends on it arriving. */
    typing(chatId: string, on: boolean): void;
    /** Deletes the person's own message for everyone. */
    remove(chatId: string, messageId: string): Promise<void>;
    /** Puts these pinned chats in this order. Other pins keep their places. */
    arrangePins(ids: string[]): Promise<void>;
    /** Shows direct chats as one. Resolves with the merged chat's id once it can be shown. */
    merge(name: string, chatIds: string[]): Promise<string>;
    /** Adds one chat to a merged chat or takes it out. Resolves with a way to undo exactly that. */
    regroup(mergedId: string, chatId: string, inside: boolean): Promise<() => Promise<void>>;
    /** Puts a chat, which may be a merged one, under one of the person's labels or takes it out. */
    label(labelId: string, chatId: string, on: boolean): Promise<void>;
    /** Ends a merged chat. Its chats stay. Resolves with a way to make it again, which gives its new id. */
    split(mergedId: string): Promise<() => Promise<string>>;
    /** Loads a file and unlocks it if it is encrypted. Rejects with `TooBig` if it is bigger than the limit. */
    load(message: Message, part: Part, within?: Within): Promise<Blob>;
    /** A small picture of a person or a chat, by the address the chat or person carries. */
    picture(address: string): Promise<Blob>;
    /** Finds messages this browser has read, in all chats or in some, by their words, what they are narrowed to, or both. */
    search(query: string, chatIds?: string[], narrow?: Narrow): Promise<Found>;
    /** Reads older messages, so that search covers more. Resolves with whether there are more to read. */
    searchFurther(chatIds?: string[]): Promise<boolean>;
    /** The index behind the search. */
    readonly searchCare: SearchCare;
}

/** What the person was writing in each conversation. Attached files aren't kept. */
export type Drafts = Record<
    string,
    {
        text: string;
        /** When it was last changed. Earlier versions didn't save that. */
        at?: number;
        people?: Person[];
        reply?: Message;
        /** The chat a merged one sends this to. */
        route?: string;
        /** The default of a merged chat. */
        preferred?: string;
    }
>;

/** Whether this browser is verified, and whether it has a key for older messages. */
export type Verification = "checking" | "needed" | "backup needed" | "done";

/** Shows the symbols in order and asks whether they match those on the other device. */
export type CompareEmoji = (emoji: readonly [symbol: string, name: string][], answer: (same: boolean) => void) => void;

/** What the app is showing before and around the inbox. */
export type Stage =
    | { kind: "opening" }
    | { kind: "other tab" }
    | { kind: "locked" }
    | { kind: "signed out"; notice?: string }
    | { kind: "open"; source: Source; userId: string; verification: Verification }
    /** Beeper ended the session, and only what wasn't sent is left. */
    | { kind: "ended"; left: Leftover[] }
    | { kind: "broken"; reason: string };

/** Something the person wrote and didn't send, kept after Beeper ended the session. */
export interface Leftover {
    /** The name of the chat it was for. */
    chat: string;
    text: string;
    file?: { id: string; name: string; mime: string };
    /** It was on its way, so it may have arrived. */
    maybeSent?: boolean;
}

/** Something unsent that only the page holds: a file that was attached, or a change to a sent message. */
export interface Unfinished {
    chatId: string;
    text: string;
    file?: { name: string; data: Blob };
}

/** Signing in and out. The demo has none. */
export interface Session {
    /** Calls back after every change. Returns a way to stop. */
    subscribe(listener: () => void): () => void;
    /** What the app shows now. */
    stage(): Stage;
    /** Asks the tab that has the account to step aside. Rejects if it can't. */
    takeOver(): Promise<void>;
    /** Signs in and opens the inbox. The password isn't kept. */
    signIn(user: string, password: string): Promise<void>;
    /** Uses the account's recovery key once. It is never stored. */
    verify(recoveryKey: string): Promise<void>;
    /** Starts verification with another device. Closing the dialog cancels it. */
    verifyWithEmoji(compare: CompareEmoji, signal: AbortSignal): Promise<void>;
    /** Signs this browser out and deletes everything it saved. */
    signOut(): Promise<void>;
    /** Opens the saved data with the person's passphrase. */
    unlock(passphrase: string): Promise<void>;
    /** Whether a passphrase protects the saved data. */
    hasLock(): boolean;
    /** Sets, changes or takes off the passphrase. */
    setLock(next: string | undefined, current?: string): Promise<void>;
    /** Saves what it can and starts the page again, which then asks for the passphrase. */
    lockNow(): Promise<void>;
    /** What the person was writing last time. */
    drafts(): Promise<Drafts>;
    /** Saves soon, or right away when a draft is gone. */
    saveDrafts(drafts: Drafts): void;
    /** Asks `unfinished` for what only the page holds, should Beeper end the session. Returns a way to stop. */
    atEnd(unfinished: () => Unfinished[]): () => void;
    /** Opens a file that was left when Beeper ended the session. */
    leftFile(file: NonNullable<Leftover["file"]>): Promise<Blob>;
}
