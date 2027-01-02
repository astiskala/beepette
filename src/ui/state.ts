/**
 * @file What the page itself remembers, such as the open chat, the drafts and the settings. Only the settings are kept
 * here for the next visit.
 */

import { pick } from "es-toolkit";
import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";
import type { Part } from "../domain/activity.ts";
import type { Wanted } from "../domain/alerts.ts";
import type { Tone } from "../domain/emoji.ts";
import type { Filter } from "../domain/filter.ts";
import type { View } from "../domain/inbox.ts";
import type { SearchFilter } from "../domain/searchFilter.ts";
import type { Day } from "../domain/timeline.ts";
import type { Media, Message, Person, Small } from "../domain/types.ts";

/** The colours that the person chose, or those of their device. */
export type Theme = "system" | "light" | "dark";
/** How large the words of messages are. */
export type TextSize = "small" | "usual" | "large" | "largest";
/** How much room messages and chats get. */
export type Density = "compact" | "comfortable" | "spacious";
/** Whether things move as the device says, or as little as possible. */
export type Motion = "system" | "less";
/** Whether colours stand out as the device says, or more. */
export type Contrast = "system" | "more";
/** What a notification may show: nothing, only who wrote, or the message too. */
export type Alerts = "off" | "name" | "text";
/** What a notification sounds like: whatever the device does, notes made by the page, or nothing. */
export type AlertSound = "device" | "chime" | "none";

/** A file waiting in the composer. */
export interface Attached {
    id: string;
    info: Media;
    data: Blob;
    url: string;
    small?: Small & { data: Blob };
    /** It may say where it was taken, and that couldn't be removed. */
    mayNamePlace?: true;
}

/** What to search messages for, and whether only in the open chat. */
interface Search {
    query: string;
    here: boolean;
    /** The chat that `here` means, if it isn't the open one. */
    chat?: string;
    filter?: SearchFilter;
    /** The result chosen last time. */
    at?: { id: string; index: number };
}

/** A step that others can see or that can't be undone: deleting a chat, or a change to a group. Also which labels a chat has,
 * where `chatId` may be a merged one. */
type Asking =
    | { what: "delete"; chatId: string }
    | { what: "add"; chatId: string }
    | { what: "edit"; chatId: string }
    | { what: "labels"; chatId: string }
    | { what: "take out"; chatId: string; person: Person };

/** A message to go to in the open chat. */
export interface Target {
    chatId: string;
    id: string;
    /** How far below the top of the messages it stood, in pixels, when the person goes back to where they were. */
    top?: number;
    /** They were at the end of the chat. */
    end?: boolean;
}

/** A day that the person wants to see in the open chat, while the messages are loaded back to it. */
export interface Jump {
    convo: string;
    day: Day;
    /** It has loaded a lot without getting there, and waits to hear whether to go on. */
    paused?: true;
}

/** A thread of the open chat. */
export interface OpenThread {
    chatId: string;
    /** The message it started with. */
    root: string;
    /** The message it was opened from. */
    from: string;
}

/** What the page itself remembers, apart from the chats and their messages. */
export interface UiState {
    selected: string | undefined;
    /** The row to focus once the open chat has left the list. It isn't opened, which would mark it as read. */
    landing: { id: string | undefined } | undefined;
    view: View;
    network: string | undefined;
    /** Shows only the chats with this label. Never set along with a network. */
    label: string | undefined;
    /** Leaves only some chats of the open list. Not kept for the next visit, when it would hide chats by surprise. */
    filter: Filter;
    /** The part of Activity that is open. */
    activity: Part;
    /** Lists all threads there, and not only those the person has something to do with. */
    everyThread: boolean;
    details: boolean;
    dialog: "new" | "palette" | "help" | "settings" | "search" | "date" | "verify" | undefined;
    /** The part of the settings to open them at. */
    settingsAt: "troubleshooting" | undefined;
    /** What the message search opens with. */
    search: Search;
    /** The search that led to the open chat, to go back to. Kept in memory only. */
    results: (Search & { convo: string }) | undefined;
    /** The message to show in the open chat, such as a search result. */
    target: Target | undefined;
    jump: Jump | undefined;
    /** The thread that is open, in the place of the details. */
    thread: OpenThread | undefined;
    /** What was unread in the open chat when it was opened. */
    unreadAtOpen: { unread: Record<string, number>; until: number } | undefined;
    theme: Theme;
    textSize: TextSize;
    density: Density;
    motion: Motion;
    contrast: Contrast;
    alerts: Alerts;
    listWidth: number;
    letterKeys: boolean;
    archiveOnReply: boolean;
    /** Archiving an unread chat also marks it as read. */
    readOnArchive: boolean;
    /** Enter sends. Otherwise it starts a new line. Ctrl or Cmd with Enter always sends. */
    enterSends: boolean;
    /** Shows where a message was deleted or disappeared. */
    showDeleted: boolean;
    /** Loads photos from others as they come into view. */
    autoLoad: boolean;
    /** Plays GIFs by themselves. */
    autoplay: boolean;
    /** Notifies about message requests too. */
    requestAlerts: boolean;
    alertsFor: Wanted;
    /** The networks that never notify in this browser. */
    silentNetworks: string[];
    alertSound: AlertSound;
    skinTone: Tone;
    /** The reaction that a double click adds, in plain yellow. Empty if it does nothing. */
    doubleClick: string;
    /** Chats to archive once a reply has arrived, with the messages that were there before it. */
    replied: Record<string, string[]>;
    drafts: Record<string, string>;
    /** When each draft was last changed. Missing for one that an earlier version saved. */
    draftedAt: Record<string, number>;
    /** People picked while writing each draft. */
    people: Record<string, Person[]>;
    replies: Record<string, Message>;
    /** A sent message being changed, and its new text so far. The draft waits meanwhile. */
    edits: Record<string, { message: Message; text: string; people: Person[] }>;
    attached: Record<string, Attached[]>;
    /** Files still being read, by conversation. Nothing is sent meanwhile, or the words would leave without them. */
    reading: Record<string, number>;
    /** A stopped recording can finish encoding while another chat is open. */
    preparingVoice: Record<string, boolean>;
    /** The photo open at full size. */
    viewing: Message | undefined;
    /** The message the person is picking a reaction for, out of all there are. */
    reacting: Message | undefined;
    /** The message the person is asked about before it is deleted. */
    removing: Message | undefined;
    /** A change to a chat that the person is asked about before it is made. */
    asking: Asking | undefined;
    /** The message whose readers and reactions are listed. */
    about: Message | undefined;
    /** The message the person is picking another chat for. */
    forwarding: Message | undefined;
    /** The chat the person is merging, or the merged chat they are adding to. */
    merging: string | undefined;
    /** Reads markers such as **bold** as formatting. */
    markers: boolean;
    /** Which chat a merged chat sends to next, picked by the person. */
    routes: Record<string, string>;
    /** Where it sends what is being written now, so that a new message can't move it. */
    held: Record<string, string>;
    /** The default the person set for each merged chat. */
    preferred: Record<string, string>;
    /** The last message sent from here in each merged chat. */
    sentOn: Record<string, { chatId: string; at: number; thread?: string }>;
    /** A `busy` one is about something under way, and stays until another takes its place. */
    toast: { text: string; undo?: () => void; again?: () => void; busy?: true } | undefined;
    set: (p: Partial<Omit<UiState, "set">>) => void;
}

const KEY = "beepette-ui";
/** The settings that stay between visits. */
const kept = [
    "theme",
    "textSize",
    "density",
    "motion",
    "contrast",
    "alerts",
    "requestAlerts",
    "alertsFor",
    "silentNetworks",
    "alertSound",
    "listWidth",
    "letterKeys",
    "enterSends",
    "markers",
    "details",
    "archiveOnReply",
    "readOnArchive",
    "showDeleted",
    "autoLoad",
    "autoplay",
    "skinTone",
    "doubleClick",
] as const;

/** The part of the state that stays between visits. */
const only = (s: Partial<UiState>): Partial<UiState> =>
    Object.fromEntries(kept.flatMap((k) => (s[k] === undefined ? [] : [[k, s[k]]])));

/** Reads what was kept from the last visit. */
function load(): Partial<UiState> {
    try {
        const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<UiState>;
        // Earlier versions also kept which chats someone wrote to. That belongs with the drafts, which are locked.
        return only(saved);
    } catch {
        return {};
    }
}

/**
 * Reads one part of the page's state in a component, and draws it again when that part changes. For several, use
 * `useParts`. Elsewhere, use `useUi.getState` and `useUi.setState`.
 */
export const useUi = create<UiState>()((set) => ({
    selected: undefined,
    view: "inbox",
    activity: "all",
    everyThread: false,
    network: undefined,
    label: undefined,
    filter: {},
    details: false,
    dialog: undefined,
    settingsAt: undefined,
    search: { query: "", here: false },
    landing: undefined,
    results: undefined,
    target: undefined,
    jump: undefined,
    thread: undefined,
    unreadAtOpen: undefined,
    theme: "system",
    textSize: "usual",
    density: "comfortable",
    motion: "system",
    contrast: "system",
    alerts: "off",
    listWidth: 312,
    letterKeys: true,
    archiveOnReply: false,
    readOnArchive: false,
    enterSends: false,
    showDeleted: true,
    autoLoad: true,
    autoplay: true,
    requestAlerts: false,
    alertsFor: "all",
    silentNetworks: [],
    alertSound: "device",
    skinTone: "",
    doubleClick: "",
    replied: {},
    drafts: {},
    draftedAt: {},
    people: {},
    replies: {},
    edits: {},
    attached: {},
    reading: {},
    preparingVoice: {},
    viewing: undefined,
    reacting: undefined,
    removing: undefined,
    asking: undefined,
    about: undefined,
    forwarding: undefined,
    merging: undefined,
    markers: true,
    routes: {},
    held: {},
    preferred: {},
    sentOn: {},
    toast: undefined,
    ...load(),
    set: (p) => set(p),
}));

/** Keeps the settings for the next visit. Without storage they last as long as the page. */
function save(s: UiState): void {
    try {
        localStorage.setItem(KEY, JSON.stringify(only(s)));
    } catch {
        // Storage can be off or full. Preferences then last until the page closes.
    }
}
save(useUi.getState());
useUi.subscribe(save);

/** A copy of a record without one of its entries. */
export function omit<T>(o: Record<string, T>, key: string): Record<string, T> {
    return Object.fromEntries(Object.entries(o).filter(([k]) => k !== key));
}

/** Reads these parts of the page's state in a component. Any other part, such as a draft, changes without drawing it. */
export const useParts = <K extends keyof UiState>(...parts: K[]): Pick<UiState, K> =>
    useUi(useShallow((s) => pick(s, parts)));

/** Stored separately so an unrelated settings change in another tab can't undo an opt-out. */
const USAGE_KEY = "beepette-share-usage";

/**
 * On until the person turns it off, unless their browser asks sites not to share data. Off when the choice can't be read.
 */
function sharingEnabled(): boolean {
    try {
        const choice = localStorage.getItem(USAGE_KEY);
        if (choice) return choice === "yes";
        return !("globalPrivacyControl" in navigator && navigator.globalPrivacyControl);
    } catch {
        return false;
    }
}

/** The browser's choice, including changes and clearing storage in another tab. */
export const useSharing = create<boolean>(() => sharingEnabled());
if (typeof window !== "undefined") {
    window.addEventListener("storage", (event) => {
        if (!event.key || event.key === USAGE_KEY) useSharing.setState(sharingEnabled());
    });
}

/** Applies the choice immediately, even when the browser can't remember it. */
export function shareUsage(on: boolean): void {
    useSharing.setState(on);
    try {
        localStorage.setItem(USAGE_KEY, on ? "yes" : "no");
    } catch {
        // This tab still honours the choice.
    }
}
