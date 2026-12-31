/** @file The keyboard shortcuts. */

import { useEffect } from "react";
import type { Source } from "../source/source.ts";
import { arrowStep } from "./arrows.ts";
import { canChange, open } from "./actions.ts";
import { bulkActions } from "./bulk.ts";
import { chatActions, DATE_ACTION } from "./chatActions.ts";
import type { Inbox } from "./data.ts";
import { pickedOf, startPicking, stopPicking, toggle, usePicking } from "./picking.ts";
import { useUi } from "./state.ts";
import { toggleUnreadOnly, UNREAD_KEY } from "./filters.ts";
import { viewAt } from "./views.ts";
import { isUnread, listsMessages, type Conversation } from "../domain/inbox.ts";
import { focusComposer, undoLast } from "./notice.ts";
import { toggleDetails } from "./threads.ts";

/** Whether this is a Mac, where Cmd does what Ctrl does elsewhere. */
export const MAC = typeof navigator !== "undefined" && /\bMac/.test(navigator.userAgent);
/** The name of the key that goes with a letter for a command on this computer. */
export const MOD = MAC ? "⌘" : "Ctrl";
/** What the Alt key is called on this computer. */
export const ALT = MAC ? "⌥" : "Alt";

/** One shortcut in the help. It has `changes` if it only works once this browser may change things. */
interface Shortcut {
    keys: string[];
    label: string;
    changes?: true;
}

/** The shortcuts as the help lists them, by what they are for. */
export const SHORTCUTS: { title: string; of: Shortcut[] }[] = [
    {
        title: "Find",
        of: [
            { keys: ["Mod", "K"], label: "Find a chat or action" },
            { keys: ["/"], label: "Search all messages" },
            { keys: ["Mod", "Shift", "F"], label: "Search the open chat" },
        ],
    },
    {
        title: "Chat list",
        of: [
            { keys: ["1", "–", "7"], label: "Go to a list, from Inbox to Outbox" },
            { keys: [UNREAD_KEY], label: "Show only unread chats, or all again" },
            { keys: ["J"], label: "Next chat" },
            { keys: ["K"], label: "Previous chat" },
            { keys: ["Alt", "↑", "↓"], label: "Previous or next chat, also while writing" },
            { keys: ["Alt", "Shift", "↑", "↓"], label: "Previous or next unread chat" },
            { keys: ["X"], label: "Select chats", changes: true },
            { keys: ["Shift", "↑", "↓"], label: "Select more chats, from the chat list", changes: true },
            { keys: ["Mod", "A"], label: "Select all, while selecting", changes: true },
        ],
    },
    {
        title: "Open chat",
        of: [
            { keys: ["E"], label: "Archive or move to inbox", changes: true },
            { keys: ["P"], label: "Pin or unpin", changes: true },
            { keys: ["U"], label: "Mark as read or unread", changes: true },
            { keys: ["M"], label: "Mute or unmute", changes: true },
            { keys: ["L"], label: "Move to or from low priority", changes: true },
            { keys: ["Z"], label: "Undo, while it is offered", changes: true },
            { keys: ["D"], label: "Show or hide details" },
            { keys: ["G"], label: "Go to a date" },
        ],
    },
    {
        title: "Messages",
        of: [
            { keys: ["↑", "↓"], label: "Move between messages, from the message list" },
            { keys: ["R"], label: "Write a message, or reply to the one in focus", changes: true },
            { keys: ["+"], label: "React to the message in focus", changes: true },
            { keys: ["Shift", "F"], label: "Forward the message in focus", changes: true },
            { keys: ["T"], label: "Open or start the thread of the message in focus" },
            { keys: ["Delete"], label: "Delete the message in focus, after asking", changes: true },
        ],
    },
    {
        title: "Writing",
        of: [
            { keys: ["Mod", "Enter"], label: "Send", changes: true },
            { keys: ["↑"], label: "Edit your last message, from an empty box", changes: true },
            { keys: ["Mod", "B"], label: "Bold", changes: true },
            { keys: ["Mod", "I"], label: "Italic", changes: true },
            { keys: ["Mod", "Shift", "X"], label: "Strikethrough", changes: true },
            { keys: ["Mod", "E"], label: "Code", changes: true },
            { keys: ["Mod", "Shift", "S"], label: "Change where a merged chat sends", changes: true },
        ],
    },
    {
        title: "Beepette",
        of: [
            { keys: ["Mod", ","], label: "Settings" },
            { keys: ["?"], label: "Show shortcuts" },
            { keys: ["Mod", "/"], label: "Show shortcuts, also while writing" },
        ],
    },
];

/** Whether someone is typing there, so that letters aren't taken for shortcuts. */
const typing = (t: EventTarget | null) =>
    t instanceof HTMLElement && (t.isContentEditable || /^(?:INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

/** Carries out a shortcut that goes with Ctrl or Cmd. Returns true when the key was used. */
function onCommand(key: string, shift: boolean): boolean {
    const ui = useUi.getState();
    if (key === "k" && !shift) ui.set({ dialog: ui.dialog === "palette" ? undefined : "palette" });
    else if (key === "," && !shift) ui.set({ dialog: "settings" });
    else if (key === "f" && shift) ui.set({ dialog: "search", search: { query: "", here: !!ui.selected } });
    // Some keyboards need Shift for a slash.
    else if (key === "/") ui.set({ dialog: ui.dialog === "help" ? undefined : "help" });
    // Not N: browsers keep Ctrl+Shift+N for a private window.
    else if (key === "s" && shift && !ui.dialog) {
        const button = document.getElementById("route");
        button?.click();
        return !!button;
    } else return false;
    return true;
}

/** The chat of the row that has the focus, if one does. */
const focusedRow = () => document.activeElement?.closest<HTMLElement>("[data-chat]")?.dataset.chat;

/** For when every chat will do. */
const any = () => true;

/** Opens the chat below (1) or above (-1) in the list, passing over those that aren't `wanted`. */
function step(source: Source, order: Conversation[], by: 1 | -1, wanted: (c: Conversation) => boolean): void {
    const { selected } = useUi.getState();
    const at = order.findIndex((c) => c.id === (selected ?? focusedRow()));
    // With no chat open, the row that has the focus is the next one.
    const beside = !selected && by > 0 ? at : at + by;
    const from = at < 0 ? 0 : beside;
    const next = by > 0 ? order.slice(from).find(wanted) : order.slice(0, from + 1).findLast(wanted);
    if (next) open(source, next);
}

/**
 * Carries out a shortcut that goes with Alt, which works while writing too. The person goes on writing in the next chat.
 * Returns true when the key was used.
 */
function onAlt(e: KeyboardEvent, source: Source, order: Conversation[]): boolean {
    const by = arrowStep(e.key);
    // In a list of choices, these keys open it.
    if (!by || e.target instanceof HTMLSelectElement || isOnTop() || usePicking.getState().ids) return false;
    const writes = document.activeElement?.id === "composer";
    step(source, order, by, e.shiftKey ? (c) => isUnread(c) && !c.muted : any);
    if (writes) requestAnimationFrame(() => focusComposer());
    return true;
}

/** Carries out a shortcut while chats are being picked, for all of them. Returns true when the key was used. */
function onPicked(key: string, source: Source, order: Conversation[], row: string | undefined): boolean {
    if (key === "x" && row) toggle(row);
    else if (key === "escape") stopPicking();
    else if (canChange(source)) {
        const picked = pickedOf(order);
        const action = bulkActions(source, picked).find((a) => a.key?.toLowerCase() === key);
        if (!action) return false;
        if (picked.length) action.run();
    } else return false;
    return true;
}

/** Carries out a shortcut of one letter or number. Returns true when the key was used. */
function onLetter(key: string, source: Source, inbox: Inbox, order: Conversation[]): boolean {
    const ui = useUi.getState();
    const view = viewAt(key);
    if (view) {
        ui.set({ view, network: undefined, label: undefined, filter: {} });
        return true;
    }
    if (key === UNREAD_KEY.toLowerCase()) {
        // The filter is for chats, so from a list of messages it goes to the inbox.
        ui.set(
            listsMessages(ui.view)
                ? { view: "inbox", filter: { what: "unread" } }
                : { filter: toggleUnreadOnly(ui.filter) },
        );
        return true;
    }
    if (key === "?") {
        ui.set({ dialog: "help" });
        return true;
    }
    if (key === "/") {
        ui.set({ dialog: "search", search: { query: "", here: false } });
        return true;
    }
    if (key === "z") return undoLast();
    const focused = focusedRow();
    // The other keys are for the open chat, which isn't the one being picked.
    if (usePicking.getState().ids) return onPicked(key, source, order, focused);
    const c = ui.selected ? inbox.byId.get(ui.selected) : undefined;
    const actions: Record<string, (() => void) | undefined> = {
        j: () => step(source, order, 1, any),
        k: () => step(source, order, -1, any),
        d: c && toggleDetails,
        g: c && DATE_ACTION.run,
        r: focusComposer,
        x: canChange(source) && order.length ? () => (focused ? toggle(focused) : startPicking()) : undefined,
        ...(c && canChange(source)
            ? {
                  ...Object.fromEntries(
                      chatActions(source, c, order).flatMap((a) => (a.key ? [[a.key.toLowerCase(), a.run]] : [])),
                  ),
              }
            : {}),
    };
    const action = actions[key];
    action?.();
    return !!action;
}

/** A question, a photo or anything else the keys don't know about, which has to be closed first. */
const isCovered = (): boolean => !useUi.getState().dialog && !!document.querySelector("dialog[open]");

/** Whether a dialog or a menu lies on top of the page. */
const isOnTop = (): boolean => !!useUi.getState().dialog || isCovered() || !!document.querySelector("[role=menu]");

/**
 * Whether shortcuts of one letter count now. They must not while the person writes, or while something is open on top.
 */
const lettersApply = (target: EventTarget | null): boolean =>
    useUi.getState().letterKeys && !typing(target) && !isOnTop();

/** Listens for the keyboard shortcuts while the page is open. */
export function useShortcuts(source: Source, inbox: Inbox, order: Conversation[]): void {
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.isComposing || e.defaultPrevented) return;
            const key = e.key.toLowerCase();
            const plain = !e.metaKey && !e.ctrlKey;
            if (e.altKey) {
                if (plain && onAlt(e, source, order)) e.preventDefault();
                return;
            }
            // Held down, a letter would go on to change the next chat too.
            const once = !e.repeat || key === "j" || key === "k";
            const used = plain
                ? once && lettersApply(e.target) && onLetter(key, source, inbox, order)
                : (MAC ? e.metaKey : e.ctrlKey) && !isCovered() && onCommand(key, e.shiftKey);
            if (used) e.preventDefault();
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [source, inbox, order]);
}
