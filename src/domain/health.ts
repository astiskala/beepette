/**
 * @file What is known about how Beepette is doing, one area at a time. An area that nothing is known about says so, and
 * never counts as working.
 */

import type { Stage } from "./unsent.ts";

/**
 * How an area is doing.
 * - healthy: works, as far as this browser can tell
 * - connecting: no answer from Beeper yet
 * - syncing: under way, and done by itself
 * - degraded: works, but less well
 * - disconnected: stopped, and tries again by itself
 * - attention: stays as it is until the person does something
 * - unknown: nothing here can tell
 */
export type Condition = "healthy" | "connecting" | "syncing" | "degraded" | "disconnected" | "attention" | "unknown";

/** What Beepette depends on. */
export type Area = "connection" | "encryption" | "storage" | "search" | "outbox" | "networks";

/** What the person can do about it. None of these sends, deletes or resets anything by itself. */
export type Remedy = "reload" | "verify" | "outbox" | "index";

/** How one area is doing, and what there is to know or do about it. */
export interface Check {
    area: Area;
    condition: Condition;
    says: string;
    note?: string;
    remedy?: Remedy;
}

/** What the app already knows. Names, ids and messages don't belong here. */
export interface Known {
    connection: {
        kind: "live" | "connecting" | "offline";
        /** Beeper answers, and messages are on their way. */
        syncing?: boolean;
        /** It doesn't try again by itself. */
        stuck?: boolean;
        /** The session is over. */
        ended: boolean;
        /** Whether the browser says that it has a network. It may have one that doesn't lead to Beeper. */
        online: boolean;
    };
    /** Whether this browser was verified. Undefined while that isn't known. */
    verified?: boolean | undefined;
    storage: {
        /** The last attempt to save failed. */
        failing: boolean;
        /** How much of what the browser allows is in use, from 0 to 1. */
        used?: number | undefined;
    };
    /** Undefined while the search index can't be asked. */
    index?:
        | {
              cleared: boolean;
              unfinished: boolean;
              progress?: { done: number; total: number };
          }
        | undefined;
    /** How far each message is that hasn't arrived. */
    unsent: Stage[];
}

/** From this share of the browser's limit on, saving may soon fail. */
const FULL = 0.9;

/** A number of messages, in words. */
const messages = (n: number) => `${n} ${n === 1 ? "message" : "messages"}`;

/** The connection to Beeper. What the browser says about its network only helps to explain why there is none. */
function connectionOf({ kind, syncing, stuck, ended, online }: Known["connection"]): Omit<Check, "area"> {
    if (ended) return { condition: "attention", says: "This session has ended" };
    if (kind === "live") return { condition: "healthy", says: "Up to date" };
    if (kind === "connecting")
        return syncing
            ? { condition: "syncing", says: "Getting messages" }
            : { condition: "connecting", says: "Connecting" };
    if (stuck)
        return {
            condition: "attention",
            says: "Not connected",
            note: "Beepette doesn't try again by itself this time.",
            remedy: "reload",
        };
    return {
        condition: "disconnected",
        says: online ? "Beeper can't be reached" : "This device is offline",
        note: "Beepette keeps trying. What you send meanwhile waits in the outbox.",
    };
}

/** Whether this browser may read and write encrypted messages. */
function encryptionOf(verified: Known["verified"]): Omit<Check, "area"> {
    if (verified === undefined) return { condition: "unknown", says: "Not known yet" };
    if (verified) return { condition: "healthy", says: "This browser is verified" };
    return {
        condition: "attention",
        says: "This browser isn't verified",
        note: "Until it is, you can't send anything, and many messages can't be read.",
        remedy: "verify",
    };
}

/** Whether this browser keeps what it is given. */
function storageOf({ storage: { failing, used }, connection }: Known): Omit<Check, "area"> {
    if (failing)
        return {
            condition: "attention",
            says: "This browser can't save",
            note: "Its storage may be full. Keep this page open until messages you sent are gone from the outbox.",
        };
    if (used !== undefined && used >= FULL)
        return {
            condition: "degraded",
            says: "Almost full",
            note: "Saving may fail soon. Free some space on this device.",
        };
    if (connection.kind !== "live") return { condition: "unknown", says: "Not known until connected" };
    return { condition: "healthy", says: "Saving works" };
}

/** Whether search and Activity have what they need. */
function searchOf(index: Known["index"]): Omit<Check, "area"> {
    if (!index) return { condition: "unknown", says: "Not known yet" };
    if (index.progress) {
        const { done, total } = index.progress;
        return {
            condition: "syncing",
            says: `Reading messages: ${done} of ${total} ${total === 1 ? "chat" : "chats"}`,
        };
    }
    if (index.unfinished)
        return {
            condition: "degraded",
            says: "A rebuild was interrupted",
            note: "Until it is done, search and Activity may miss messages.",
            remedy: "index",
        };
    if (index.cleared)
        return {
            condition: "degraded",
            says: "The index was cleared",
            note: "Search and Activity stay empty until you rebuild it.",
            remedy: "index",
        };
    return { condition: "healthy", says: "Ready" };
}

/** Whether what the person sent has left. One that isn't confirmed says nothing about the network it went to. */
function outboxOf(unsent: Stage[]): Omit<Check, "area"> {
    if (!unsent.length) return { condition: "healthy", says: "Nothing is waiting" };
    const count = (...stages: Stage[]) => unsent.filter((s) => stages.includes(s)).length;
    const [failed, unsure] = [count("failed"), count("unknown")];
    const parts = [
        ...(failed ? [`${messages(failed)} not sent`] : []),
        ...(unsure ? [`${messages(unsure)} may not be sent`] : []),
    ];
    if (parts.length) return { condition: "attention", says: parts.join(", "), remedy: "outbox" };
    return { condition: "healthy", says: `${messages(unsent.length)} on the way`, remedy: "outbox" };
}

/** Every area, in the order in which trouble with one spreads to the next. */
export const healthOf = (known: Known): Check[] => [
    { area: "connection", ...connectionOf(known.connection) },
    { area: "encryption", ...encryptionOf(known.verified) },
    { area: "storage", ...storageOf(known) },
    { area: "search", ...searchOf(known.index) },
    { area: "outbox", ...outboxOf(known.unsent) },
    // No format or request that Beepette may use tells this, and a working connection to Beeper doesn't prove it.
    {
        area: "networks",
        condition: "unknown",
        says: "Not known here",
        note: "Beepette can't see whether your accounts are still connected to their networks. Beeper shows that.",
    },
];

/** The worst comes first. */
const ORDER: Condition[] = ["attention", "disconnected", "degraded", "connecting", "syncing", "unknown", "healthy"];

/** How everything is doing together. The networks are never known, so they would hide all the rest. */
export function overall(checks: Check[]): Condition {
    const all = new Set(checks.filter((c) => c.area !== "networks").map((c) => c.condition));
    return ORDER.find((c) => all.has(c)) ?? "unknown";
}
