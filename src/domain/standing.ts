/**
 * @file What is known about one message: how it stands, what that means, and what the person can safely do. The chat list,
 * the chat, its message window, the outbox and Troubleshooting all take their words from here, so they can't disagree.
 */

import type { Delivery, Message, Progress } from "./types.ts";
import type { Stage, Unsent } from "./unsent.ts";

/**
 * How one of the person's own messages stands: the stage the outbox gives it, or how far it got without needing the
 * outbox.
 */
export type Standing = Stage | "accepted" | "sent" | "delivered";

/** What each standing is called, everywhere. */
export const STANDINGS: Record<Standing, string> = {
    failed: "Not sent",
    unknown: "May not be sent",
    waiting: "Waiting to send",
    blocked: "Behind an earlier message",
    sending: "Sending",
    held: "Held by Beeper",
    accepted: "Sent to Beeper, not confirmed by the network",
    sent: "Sent",
    delivered: "Delivered",
};

/**
 * What the person can do about a message. Only "retry" sends, and only when they press it. None of these changes where
 * a message goes.
 */
type Step = "retry" | "drop" | "earlier" | "verify" | "health";

/** What bears on a message besides itself. */
export interface Around {
    /** The network and account that the message is fixed to. */
    place: string;
    connection: { live: boolean; ended: boolean; text: string };
    /** Whether this browser was verified. Undefined while that isn't known. */
    verified: boolean | undefined;
    /** Why nothing can be written in its chat. */
    closed?: string | undefined;
}

/** Whether a message needs the person. */
export const isBad = (standing: Standing | undefined): boolean => standing === "failed" || standing === "unknown";

/** What there is to say about a message. */
export interface Explained {
    label: string;
    says: string;
    note?: string;
    steps: Step[];
}

/** Whether two messages are the same one. A queued edit has the id of the message it changes. */
const isSame = (a: Message, b: Message): boolean =>
    a.chatId === b.chatId && a.queuedId === b.queuedId && (a.queuedId !== undefined || a.id === b.id);

/** What the outbox holds on a message. */
export const listedIn = (outbox: readonly Unsent[], m: Message): Unsent | undefined =>
    outbox.find((u) => isSame(u.message, m));

/** How a message stands. Undefined for someone else's, or for one with nothing to tell. */
export function standingOf(m: Message, listed: Unsent | undefined): Standing | undefined {
    if (!m.mine || !m.delivery) return undefined;
    // Of a deletion, only that it went wrong is worth a word.
    if (m.body.kind === "deleted" && m.delivery !== "failed") return undefined;
    // Only the outbox sees the messages before it, and how long the network has kept silent. The rest is in the message,
    // which can be newer.
    if (m.delivery === "waiting" && listed?.stage === "blocked") return "blocked";
    return heldOr(m.delivery, listed);
}

/** Tells a message that Beeper holds for too long from one that was only just sent. */
function heldOr(delivery: Delivery, listed: Unsent | undefined): Standing {
    const isSilent = delivery === "accepted" || delivery === "sending";
    return isSilent && listed?.stage === "held" ? "held" : delivery;
}

/** What the chat list keeps of how a message stands. Its preview already says so if it went wrong. */
export function progressOf(m: Message): Progress | undefined {
    const standing = standingOf(m, undefined);
    if (!m.delivery || !standing || isBad(standing)) return undefined;
    return { id: m.id, delivery: m.delivery, ...(m.seen?.length ? { seen: m.seen } : {}) };
}

/** How the message that the list shows of a chat stands, in the same words as in the chat. */
export const standingIn = (chatId: string, { id, delivery }: Progress, outbox: readonly Unsent[]): Standing =>
    heldOr(
        delivery,
        outbox.find(({ message }) => message.chatId === chatId && message.id === id),
    );

/** The message that has to be settled before this one can leave. The queue keeps the order of the outbox. */
export const behind = (outbox: readonly Unsent[], m: Message): Message | undefined =>
    outbox.find(
        ({ message, stage }) =>
            message.chatId === m.chatId &&
            message.queuedId !== undefined &&
            (stage === "failed" || stage === "unknown"),
    )?.message;

/** What a standing is called for this message, which may be an edit or a deletion that went wrong. */
export function labelOf(m: Message, standing: Standing): string {
    if (standing !== "failed" && standing !== "unknown") return STANDINGS[standing];
    if (m.body.kind === "deleted") return "Not deleted";
    if (!m.edited) return STANDINGS[standing];
    return standing === "failed" ? "Edit not sent" : "Edit may not be sent";
}

/** A place at the start of a sentence. */
const start = (place: string): string => place.charAt(0).toUpperCase() + place.slice(1);

/** What to do before sending the same words again. Even a reported failure can turn out to have arrived. */
const onceMore = ({ edited }: Message): string =>
    edited ? "" : " Check there before you write it again, or it may arrive twice.";

/** What the network's bridge said went wrong, as a sentence. */
const reported = ({ problem }: Message): string => (problem ? ` ${problem.replace(/[.!]?$/, ".")}` : "");

/** What it means that nobody knows whether a message arrived. */
function unknownMeaning(m: Message, place: string): string {
    if (m.queuedId === undefined) {
        return `Beeper has it, but can't tell whether it got to ${place}.${reported(m)}${onceMore(m)}`;
    }
    // The reason is that of the last try. One before it had no answer.
    if (m.problem) {
        return `${m.problem} An earlier try may have arrived. Check in Beeper before trying again, or it may arrive twice.`;
    }
    return "No answer came back. Check in Beeper before trying again, or it may arrive twice.";
}

/** What a standing means, without naming a cause that isn't known. */
function meaning(m: Message, standing: Standing, { place, connection }: Around): string {
    switch (standing) {
        case "waiting":
            if (connection.ended) return `It stays here. ${connection.text}.`;
            return connection.live ? "It goes out by itself." : "It goes out once Beeper can be reached.";
        case "blocked":
            return "It goes out once the one before it in this chat is sent or deleted.";
        case "sending":
            return "No answer has come back yet.";
        case "held":
            return `Beeper has it, but ${place} hasn't confirmed it yet.`;
        case "accepted":
            return `Beeper has it. ${start(place)} hasn't said whether it arrived, and some networks never do.`;
        case "sent":
            return `${start(place)} has it, but hasn't said whether it reached anyone's device.`;
        case "delivered":
            return "It reached someone's device.";
        case "failed":
            if (m.queuedId !== undefined || m.body.kind === "deleted") return m.problem ?? "The reason isn't known.";
            return `Beeper has it, but reports that it didn't get to ${place}.${reported(m)}${onceMore(m)}`;
        case "unknown":
            return unknownMeaning(m, place);
    }
}

/** What the person can do about a message that is still in this browser. Beeper has the others, so nothing here can. */
function stepsFor(standing: Standing, { connection, verified, closed }: Around): Step[] {
    switch (standing) {
        case "waiting":
            return ["drop", ...(connection.live ? [] : ["health" as const])];
        case "blocked":
            return ["earlier", "drop"];
        case "failed":
        case "unknown":
            return [
                ...(verified && closed === undefined ? ["retry" as const] : []),
                "drop",
                ...(verified === false ? ["verify" as const] : []),
            ];
        case "sending":
        case "held":
        case "accepted":
        case "sent":
        case "delivered":
            return [];
    }
}

/** Explains how one of the person's own messages stands. */
export function explain(m: Message, standing: Standing, around: Around): Explained {
    const says = meaning(m, standing, around);
    const isQueued = m.queuedId !== undefined;
    // The queue may have failed for that very reason.
    const note = isQueued && around.closed !== says ? around.closed : undefined;
    return {
        label: labelOf(m, standing),
        says,
        ...(note ? { note } : {}),
        steps: isQueued ? stepsFor(standing, around) : [],
    };
}

/** What can still make a message readable. */
const lockedNote = (verified: boolean | undefined): string =>
    verified === false
        ? "Verify this browser to read older messages."
        : "It shows by itself if this browser gets the key.";

/** Explains why a message has no words to show. Undefined if it has. */
export function explainMissing({ body }: Message, verified: boolean | undefined): Explained | undefined {
    if (body.kind === "locked") {
        return {
            label: "Can't be read yet",
            says: body.reason,
            note: lockedNote(verified),
            steps: [verified === false ? "verify" : "health"],
        };
    }
    if (body.kind !== "deleted") return undefined;
    return body.expired
        ? { label: "Message disappeared", says: "Its time was up. Beepette can't bring it back.", steps: [] }
        : { label: "Message deleted", says: "Beepette can't bring it back.", steps: [] };
}
