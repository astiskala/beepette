/**
 * @file Decides whether something may leave now. It asks the chat itself each time, since the list on screen can lag
 * behind, and gives the reason if it may not.
 */

import type { Room } from "matrix-js-sdk";
import { routeOf } from "../beeper/formats.ts";
import { allowedFor, canEdit, fitFile, takesReaction, type Allowed } from "../domain/allowed.ts";
import type { Queued } from "../domain/outbox.ts";
import { blockedReason } from "../domain/route.ts";
import type { Chat, Message } from "../domain/types.ts";
import type { Draft } from "../source/source.ts";
import { toMessage } from "./messages.ts";
import { isFromHere } from "./queue.ts";
import * as rooms from "./rooms.ts";

const NOT_ALLOWED = "This chat's network doesn't allow that, or not any more.";
const MOVED = "This chat's network or account changed. Check where it would go, then write it again.";

/**
 * Why the network doesn't allow this for one message, going by what its bridge says now. `copy` stands in for a
 * message that isn't loaded, such as the one a kept reply answers.
 */
export function forbids(
    room: Room,
    known: Chat | undefined,
    messageId: string,
    what: keyof Allowed,
    copy?: Message,
): string | undefined {
    if (!known) return "This chat is gone.";
    const chat = { ...known, route: routeOf(rooms.bridgesOf(room)), capabilities: rooms.capabilitiesOf(room) };
    const event = room.findEventById(messageId);
    const message = event ? toMessage(room, event, room.myUserId) : copy;
    if (!message) return blockedReason(chat) ?? "That message isn't loaded.";
    const can = allowedFor(message, chat, true, Date.now())[what];
    return can ? undefined : (blockedReason(chat) ?? NOT_ALLOWED);
}

/** The same for a reaction. The person can always take back their own, whichever it is. */
export const forbidsReaction = (
    room: Room,
    known: Chat | undefined,
    messageId: string,
    key: string,
    adding: boolean,
): string | undefined =>
    forbids(room, known, messageId, "react") ??
    (adding && !takesReaction(rooms.capabilitiesOf(room), key)
        ? "This chat's network doesn't accept that reaction."
        : undefined);

/** The same for a vote. */
export function forbidsVote(
    room: Room,
    known: Chat | undefined,
    pollId: string,
    answers: string[],
): string | undefined {
    const event = room.findEventById(pollId);
    const poll = event && toMessage(room, event, room.myUserId).body;
    const fits = poll?.kind === "poll" && answers.length <= poll.most;
    return (
        forbids(room, known, pollId, "vote") ??
        (fits && answers.every((a) => poll.options.some((o) => o.id === a))
            ? undefined
            : "This poll doesn't take that answer.")
    );
}

/**
 * Why a message may not go into a thread. A bridge that doesn't know the thread's first message puts the reply in the
 * chat itself, where others see it, so it must be loaded, still there, and known to the network.
 */
function forbidsThread(room: Room, known: Chat | undefined, root: string): string | undefined {
    const event = room.findEventById(root);
    if (!event) return "The first message of this thread isn't loaded. Scroll up to it, then try again.";
    const first = toMessage(room, event, room.myUserId);
    if (first.body.kind === "deleted") return "The first message of this thread was deleted, so it takes no replies.";
    if (first.delivery === "accepted" && isFromHere(event)) {
        return "The first message of this thread hasn't reached the network yet.";
    }
    return forbids(room, known, root, "thread");
}

/** Why a queued edit may not leave. Its message may not be loaded, but when that was sent is kept with the edit. */
function forbidsEdit(room: Room, known: Chat | undefined, id: string, sentAt: number | undefined): string | undefined {
    if (room.findEventById(id)) return forbids(room, known, id, "edit");
    if (sentAt === undefined) return "The message this changes isn't loaded. Scroll up to it, then try again.";
    return canEdit(rooms.capabilitiesOf(room), sentAt, Date.now()) ? undefined : NOT_ALLOWED;
}

/** Why a queued edit, reply or file may not leave, going by what the network allows now. */
function outdated(room: Room, known: Chat | undefined, item: Queued): string | undefined {
    if (item.edits) return forbidsEdit(room, known, item.edits, item.editsAt);
    const can = rooms.capabilitiesOf(room);
    const stopped = item.thread && forbidsThread(room, known, item.thread.id);
    if (stopped) return stopped;
    const missing = [item.replyTo && !item.thread && !can.reply, item.poll && !can.polls, item.spot && !can.location];
    if (missing.some(Boolean)) return NOT_ALLOWED;
    if (!item.file) return undefined;
    const fit = fitFile(item.file, can, "This chat's network");
    if (!fit.ok) return fit.reason;
    const changed = fit.kind !== item.file.kind || fit.loops !== (item.file.loops ?? false);
    return changed || (item.text && !fit.rule.caption) ? NOT_ALLOWED : undefined;
}

/** Why a queued message may not leave. */
export function stopQueued(room: Room | null | undefined, known: Chat | undefined, item: Queued): string | undefined {
    if (!room || !rooms.samePlace(rooms.placeOf(room), item)) return MOVED;
    return outdated(room, known, item);
}

/** Where a new message goes. Throws if that isn't where the screen says, or the network doesn't allow it. */
export function placeFor(
    room: Room | null | undefined,
    shown: { chat: Chat; place: rooms.Place | undefined } | undefined,
    { edits, replyTo, thread }: Draft,
): rooms.Place {
    const blocked = shown ? blockedReason(shown.chat) : "This chat is gone.";
    if (blocked) throw new Error(blocked);
    const place = room && rooms.placeOf(room);
    if (!place || !rooms.samePlace(place, shown?.place)) throw new Error(MOVED);
    if ([edits, replyTo, thread?.first].some((m) => m && m.chatId !== room.roomId)) {
        throw new Error("That message is in another chat.");
    }
    const stopped =
        (edits && forbids(room, shown?.chat, edits.id, "edit", edits)) ??
        (replyTo && forbids(room, shown?.chat, replyTo.id, "reply", replyTo)) ??
        (thread && forbidsThread(room, shown?.chat, thread.first.id));
    if (stopped) throw new Error(stopped);
    return place;
}
