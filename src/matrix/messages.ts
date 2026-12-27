/**
 * @file Turns the library's events into messages the app can show: their words and files, edits, replies, reactions,
 * votes, and how far each got. Anyone can put anything in an event, so every field is checked.
 */

import { DecryptionFailureCode } from "matrix-js-sdk/lib/crypto-api";
import { EventStatus, EventTimeline } from "matrix-js-sdk";
import type { MatrixEvent, Room } from "matrix-js-sdk";
import { moment, callIn, deliveryOf, disappearing, num, obj, placeIn, str, type Json } from "../beeper/formats.ts";
import { linkInfos } from "../beeper/links.ts";
import { answersIn, POLL_END, pollIn, VOTE } from "../beeper/polls.ts";
import { naming } from "../domain/activity.ts";
import type { About } from "../domain/findable.ts";
import { bare } from "../domain/emoji.ts";
import { tally } from "../domain/polls.ts";
import { bodyText, reactionText, searchable } from "../domain/preview.ts";
import { repliedTo, threadIn } from "./relations.ts";
import { pictureOfMember, startedAt } from "./rooms.ts";
import { isPlain, plainText } from "../domain/rich.ts";
import type { Chat, Body, Media, Message, Poll, Reaction, Rich } from "../domain/types.ts";
import { richFrom } from "./html.ts";
import { bridgesOf } from "./rooms.ts";

const WAITING = "The key for this message hasn't reached this browser yet.";
/** For a failure that the library doesn't explain, or whose cause wouldn't help the person. */
const UNEXPLAINED = "This browser couldn't unlock it.";
/** Why a message can't be read, in words for the person. */
const REASONS: Partial<Record<DecryptionFailureCode, string>> = {
    [DecryptionFailureCode.MEGOLM_UNKNOWN_INBOUND_SESSION_ID]: WAITING,
    [DecryptionFailureCode.OLM_UNKNOWN_MESSAGE_INDEX]: WAITING,
    [DecryptionFailureCode.HISTORICAL_MESSAGE_NO_KEY_BACKUP]:
        "Verify this browser with your recovery key to read older messages.",
    [DecryptionFailureCode.HISTORICAL_MESSAGE_BACKUP_UNCONFIGURED]:
        "Verify this browser with your recovery key to read older messages.",
    [DecryptionFailureCode.HISTORICAL_MESSAGE_WORKING_BACKUP]: "Your key backup doesn't have the key for this message.",
    [DecryptionFailureCode.HISTORICAL_MESSAGE_USER_NOT_JOINED]: "This was sent before you joined.",
    [DecryptionFailureCode.MEGOLM_KEY_WITHHELD]: "The sender chose not to share the key with this browser.",
    [DecryptionFailureCode.MEGOLM_KEY_WITHHELD_FOR_UNVERIFIED_DEVICE]:
        "The sender only shares keys with verified devices. Verify this browser.",
};

/** Whether an event is an edit of another one. */
const isEdit = (e: MatrixEvent) => e.getRelation()?.rel_type === "m.replace";

/** Whether an event is an edit of this message. Only the author of a message can change it. */
export const isEditOf = (edit: MatrixEvent, e: MatrixEvent): boolean =>
    isEdit(edit) &&
    !edit.isRedacted() &&
    edit.getRelation()?.event_id === e.getId() &&
    edit.getSender() === e.getSender();

/**
 * Applies an edit to its message, if that is in this page. Pages come newest first, so the first edit of a message is
 * the one that counts.
 */
export function applyEdit(edit: MatrixEvent, page: MatrixEvent[]): void {
    const target = page.find((e) => isEditOf(edit, e));
    if (target && !target.replacingEvent()) target.makeReplaced(edit);
}

/** Whether a message with this content names the person. */
const namesIn = (content: Json, body: Body, me: string, reply: boolean) =>
    naming(body, obj(content["m.mentions"]).user_ids, me, reply);

/** What an edit makes of a message, for search. */
export function editIn(e: MatrixEvent, me: string): { of: string; text: string; names: About["names"] } | undefined {
    const of = isEdit(e) && !e.isRedacted() && !isLocked(e) && e.getRelation()?.event_id;
    if (!of) return undefined;
    const content = obj(e.getContent()["m.new_content"]);
    const body = bodyOf(e.getType(), content);
    // An edit doesn't say whether its message is a reply, so what it lists counts for less.
    return { of, text: searchable(body) ?? "", names: namesIn(content, body, me, true) };
}

/** Whether a message, or an edit of one, couldn't be unlocked. */
export const isUnreadable = (e: MatrixEvent): boolean =>
    e.isDecryptionFailure() && !e.isRedacted() && (isEdit(e) || isMessage(e));

/** Something a person sent, as opposed to an edit, a reaction or a change to the chat. */
export function isMessage(e: MatrixEvent): boolean {
    const type = e.getWireType();
    return (
        !e.isState() &&
        !isEdit(e) &&
        (type === "m.room.message" ||
            type === "m.room.encrypted" ||
            type === "m.sticker" ||
            type.endsWith("poll.start")) &&
        !hiddenInside(e)
    );
}

/** Whether an unlocked event isn't a message after all. It can turn out to be a reaction or some other signal. */
function hiddenInside(e: MatrixEvent): boolean {
    if (!e.isEncrypted() || e.isRedacted() || e.isDecryptionFailure() || e.getType() === "m.room.encrypted")
        return false;
    return !/^(?:m\.room\.message|m\.sticker|.*poll\.start)$/.test(e.getType());
}

/** What older clients put before a reply. It always names the sender and ends with an empty line. */
const QUOTED = /^> (?:\* )?<@[^>\n]+>.*\n(?:>.*\n)*\n/;

/** Whether a message answers another one. */
const isReply = (content: Json) => !!obj(obj(content["m.relates_to"])["m.in_reply_to"]).event_id;

/** The words without what older clients add in front: the quoted message of a reply, and a name from the bridge. */
function wordsOf(content: Json): string {
    const body = str(content.body) ?? "";
    const words = isReply(content) ? body.replace(QUOTED, "") : body;
    const profile = obj(content["com.beeper.per_message_profile"]);
    const name = `${str(profile.displayname) ?? ""}: `;
    return profile.has_fallback === true && words.startsWith(name) ? words.slice(name.length) : words;
}

/** The words of a message, with formatting if it has any. The words follow the formatted version, so both agree. */
function textOf(content: Json): { text: string; rich?: Rich[] } {
    const html = content.format === "org.matrix.custom.html" ? str(content.formatted_body) : undefined;
    const rich = html && richFrom(html);
    const text = rich ? plainText(rich) : "";
    if (rich && text) return isPlain(rich) ? { text } : { text, rich };
    return { text: wordsOf(content) };
}

/** Reads what a message holds, by its type. Unknown types say that they can't be shown. */
function bodyOf(type: string, content: Json): Body {
    if (type === "m.sticker") return attachment("m.sticker", content);
    // Some bridges send a poll as an ordinary message that tells people to vote elsewhere.
    const poll = pollIn(content);
    if (poll) return poll;
    if (type !== "m.room.message")
        return { kind: "unsupported", what: type.includes("poll") ? "a poll" : "a new kind of message" };
    if (content["com.beeper.view_limited"])
        return { kind: "unsupported", what: "a file that can only be viewed a set number of times" };
    const call = callIn(content);
    if (call) return { kind: "call", ...call };
    switch (content.msgtype) {
        case "m.text":
            return { kind: "text", ...textOf(content) };
        case "m.emote":
            return { kind: "text", text: `* ${textOf(content).text}` };
        case "m.notice":
            return { kind: "notice", text: textOf(content).text };
        case "m.image":
        case "m.audio":
        case "m.video":
        case "m.file":
            return attachment(content.msgtype, content);
        case "m.location": {
            const at = placeIn(content.geo_uri);
            return { kind: "location", ...textOf(content), ...(at ? { at } : {}) };
        }
        default: {
            const { text } = textOf(content);
            return { kind: "unsupported", what: "a new kind of message", ...(text ? { text } : {}) };
        }
    }
}

const NAMES = {
    image: "Photo",
    sticker: "Sticker",
    video: "Video",
    audio: "Audio",
    voice: "Voice message",
    file: "File",
};
/** Reads a size or length that only makes sense above zero. */
const positive = (v: unknown) => {
    const n = num(v);
    return n !== undefined && n > 0 ? n : undefined;
};

/** Reads a file, picture, video or sound from a message. */
function attachment(type: "m.image" | "m.sticker" | "m.audio" | "m.video" | "m.file", content: Json): Media {
    const info = obj(content.info);
    const kind =
        type === "m.audio" && content["org.matrix.msc3245.voice"]
            ? "voice"
            : (
                  {
                      "m.image": "image",
                      "m.sticker": "sticker",
                      "m.audio": "audio",
                      "m.video": "video",
                      "m.file": "file",
                  } as const
              )[type];
    const body = str(content.body);
    const name = str(content.filename);
    const { text, ...rest } = textOf(content);
    // A separate file name means the body is a caption, unless it only repeats the name.
    const captioned = name !== undefined && text !== "" && text !== name;
    const [bytes, width, height, ms] = [info.size, info.w, info.h, info.duration].map(positive);
    const waveform = obj(content["org.matrix.msc1767.audio"]).waveform;
    return {
        kind,
        name: name ?? body ?? NAMES[kind],
        mime: str(info.mimetype) ?? "",
        ...(bytes ? { bytes } : {}),
        ...(width && height ? { width, height } : {}),
        ...(ms ? { seconds: ms / 1000 } : {}),
        ...(kind === "voice" && Array.isArray(waveform)
            ? { levels: waveform.slice(0, 1000).map((v) => Math.min(1, Math.max(0, (num(v) ?? 0) / 1024))) }
            : {}),
        ...(info["fi.mau.gif"] === true ? { loops: true } : {}),
        ...(info.thumbnail_url || info.thumbnail_file ? { preview: true } : {}),
        ...(captioned ? { caption: text, ...rest } : {}),
    };
}

/** Whether and when a message disappears. An edit may leave the timer out, which doesn't make the message stay. */
export const disappears = (e: MatrixEvent) =>
    disappearing(e.getOriginalContent(), moment(e.getTs())) ?? disappearing(e.getContent(), moment(e.getTs()));

/** What a message says. An edit that is still locked would only hide the words that can be read. */
const contentOf = (e: MatrixEvent): Json => (isLocked(e.replacingEvent()) ? e.getOriginalContent() : e.getContent());
/** Whether an event is still encrypted, because its key is missing or it wasn't tried yet. */
export const isLocked = (e: MatrixEvent | null): boolean =>
    !!e && (e.isDecryptionFailure() || e.getType() === "m.room.encrypted");

/** What to show for an event: its content, or a note that it was deleted, has disappeared or is locked. */
function eventBody(e: MatrixEvent): Body {
    if (e.isRedacted()) return { kind: "deleted" };
    const end = disappears(e)?.at;
    if (end !== undefined && end <= Date.now()) return { kind: "deleted", expired: true };
    if (e.isDecryptionFailure())
        return {
            kind: "locked",
            reason: REASONS[e.decryptionFailureReason ?? DecryptionFailureCode.UNKNOWN_ERROR] ?? UNEXPLAINED,
        };
    if (e.getType() === "m.room.encrypted") return { kind: "locked", reason: "Unlocking this message." };
    return bodyOf(e.getType(), contentOf(e));
}

/** The accounts that report on this chat for its network. */
const bridgeBots = (room: Room): string[] => bridgesOf(room).flatMap((b) => b.bot ?? []);

/** The server part of a user id. */
const serverOf = (userId: string) => userId.slice(userId.indexOf(":"));

/**
 * The name of a sender. A bridge names senders it has no account for. Anyone else could use that to pass for another
 * person.
 */
function nameOf(room: Room, userId: string, content: Json): string {
    const claimed = str(obj(content["com.beeper.per_message_profile"]).displayname);
    // The people a bridge speaks for live on the same server as its bot.
    if (claimed && bridgeBots(room).some((bot) => serverOf(bot) === serverOf(userId))) return claimed;
    return room.getMember(userId)?.rawDisplayName ?? userId;
}

/** The events that refer to another one in a given way. */
const children = (room: Room, id: string, rel: string, type: string): MatrixEvent[] =>
    room.relations.getChildEventsForEvent(id, rel, type)?.getRelations() ?? [];

/** What a bridge sends to say what became of a message. */
const REPORT = "com.beeper.message_send_status";

/** Whether an event is a report on this message. Anyone can send one, so `deliveryIn` decides what counts. */
export const isReportOn = (e: MatrixEvent, id: string | undefined): boolean =>
    e.getType() === REPORT && e.getRelation()?.event_id === id;

/** How far one of the person's messages got, as the bridge reports it. */
export function deliveryIn(room: Room, id: string): Pick<Message, "delivery" | "problem"> {
    const reports = children(room, id, "m.reference", REPORT);
    // Only the bridge knows. Anyone in the chat can send an event that looks like its report.
    const bots = reports.length ? bridgeBots(room) : [];
    const statuses = reports.filter((e) => bots.includes(e.getSender() ?? ""));
    const status = obj(
        statuses
            .toSorted((a, b) => a.getTs() - b.getTs())
            .at(-1)
            ?.getContent(),
    );
    // Beeper has every message of ours that it shows, even when the network never says so.
    const delivery = deliveryOf(status) ?? "accepted";
    const problem = delivery === "failed" ? str(status.message) : undefined;
    return { delivery, ...(problem ? { problem } : {}) };
}

/** The message that was replied to, as much of it as is known here. */
function replyIn(room: Room, id: string, me: string): NonNullable<Message["replyTo"]> {
    const original = room.findEventById(id);
    if (!original) return { id, senderName: "Earlier message", text: "Load older messages to see it" };
    const sender = original.getSender() ?? "";
    const senderName = sender === me ? "You" : nameOf(room, sender, obj(original.getContent()));
    return { id, senderName, text: bodyText(eventBody(original)) };
}

/** How far a message got, without the reason for a problem. */
const statusOf = (room: Room, id: string) => deliveryIn(room, id).delivery;

/** What to show for a reaction. A custom emoji is a picture, so its name stands in for it. */
const labelOf = (key: string, event: MatrixEvent): string =>
    key.startsWith("mxc://") ? (str(event.getContent()["com.beeper.reaction.shortcode"]) ?? "custom emoji") : key;

/** Whether an event was deleted, or was never sent. */
const isGone = (e: MatrixEvent) => e.isRedacted() || e.status === EventStatus.CANCELLED;

/** Reactions to one message, without those a bridge turned down. */
function reactionEvents(room: Room, id: string): { key: string; event: MatrixEvent }[] {
    return children(room, id, "m.annotation", "m.reaction").flatMap((event) => {
        const key = str(event.getRelation()?.key);
        return key && !isGone(event) && statusOf(room, event.getId() ?? "") !== "failed" ? [{ key, event }] : [];
    });
}

/** The person's own reaction to a message with this emoji, if there is one. */
export const myReaction = (room: Room, id: string, me: string, key: string): MatrixEvent | undefined =>
    reactionEvents(room, id).find((r) => bare(r.key) === bare(key) && r.event.getSender() === me)?.event;

/** Counts the reactions to a message by emoji, and notes which are the person's own. */
function reactionsIn(room: Room, id: string, me: string): Reaction[] {
    const found = new Map<string, Reaction>();
    for (const { key, event } of reactionEvents(room, id)) {
        const label = labelOf(key, event);
        const entry = found.get(bare(key)) ?? { key, label, count: 0, mine: false, by: [] };
        const sender = event.getSender() ?? "";
        found.set(bare(key), {
            ...entry,
            count: entry.count + 1,
            mine: entry.mine || sender === me,
            by: [...(entry.by ?? []), sender === me ? "You" : nameOf(room, sender, {})],
        });
    }
    return [...found.values()];
}

/**
 * A reaction newer than every loaded message, if it is by the person or to one of their messages.
 * Beeper's own list leaves out the rest. `spare` is a message known from elsewhere.
 */
export function newestReaction(room: Room, me: string, spare?: MatrixEvent): { at: number; text: string } | undefined {
    for (const e of room.getLiveTimeline().getEvents().toReversed()) {
        if (isMessage(e)) return undefined;
        const relation = obj(e.getRelation());
        const [to, key] = [str(relation.event_id), str(relation.key)];
        if (e.getType() !== "m.reaction" || !to || !key || isGone(e)) continue;
        const target = room.findEventById(to) ?? (spare?.getId() === to ? spare : undefined);
        const by = e.getSender() ?? "";
        if ((by !== me && target?.getSender() !== me) || statusOf(room, e.getId() ?? "") === "failed") continue;
        const who = by === me ? "You" : nameOf(room, by, {});
        // The preview would outlast the words of a message that disappears.
        const lasting = target && !disappears(target) ? toMessage(room, target, me, true) : undefined;
        const text = reactionText(who, labelOf(key, e), lasting);
        return { at: moment(e.getTs()), text };
    }
    return undefined;
}

/**
 * What the list shows of a chat. A newer reaction moves it up, but neither unarchives it nor counts as unread. Without
 * a known message, only a chat that the person started has a date. Bridges make rooms for old contacts too, so a new
 * room says nothing about activity.
 */
export function headline(
    room: Room,
    me: string,
    latest: { at: number; mine: boolean; preview: string } | undefined,
    spare: MatrixEvent | undefined,
    empty: boolean,
): Pick<Chat, "lastActivity" | "lastMessage" | "preview"> {
    const last: Pick<Chat, "lastMessage"> = latest
        ? { lastMessage: { at: latest.at, mine: latest.mine } }
        : empty
          ? { lastMessage: "none" }
          : {};
    const reaction = newestReaction(room, me, spare);
    return reaction && reaction.at > (latest?.at ?? 0)
        ? { ...last, lastActivity: reaction.at, preview: reaction.text }
        : { ...last, lastActivity: latest?.at ?? startedAt(room, me), preview: latest?.preview ?? "" };
}

/**
 * Adds the votes to a poll, and whether it has ended. Votes come after their poll, so whoever has the poll loaded has
 * all of them.
 */
function countVotes(room: Room, e: MatrixEvent, poll: Poll, me: string): Poll {
    const id = e.getId() ?? "";
    const related = (type: string) => children(room, id, "m.reference", type).filter((x) => !isGone(x));
    const failed = (x: MatrixEvent) => statusOf(room, x.getId() ?? "") === "failed";
    const votes = related(VOTE).toSorted((a, b) => a.getTs() - b.getTs());
    const state = room.getLiveTimeline().getState(EventTimeline.FORWARDS);
    const mayEnd = (by: string) => by === e.getSender() || state?.maySendRedactionForEvent(e, by) === true;
    const ends = related(POLL_END).filter((x) => mayEnd(x.getSender() ?? ""));
    const last = votes.findLast((v) => v.getSender() === me);
    const counted = tally(
        poll,
        votes
            .filter((v) => !failed(v))
            .map((v) => ({ by: v.getSender() ?? "", at: v.getTs(), answers: answersIn(v.getContent()) })),
        me,
        ends.length ? Math.min(...ends.map((x) => x.getTs())) : undefined,
    );
    return last && failed(last) ? { ...counted, refused: true } : counted;
}

/** What became of the person's own message, or of its newest edit or its deletion. */
function outcomeIn(room: Room, e: MatrixEvent): Pick<Message, "delivery" | "problem"> {
    const removal = str(obj(e.getUnsigned().redacted_because).event_id);
    if (e.isRedacted()) {
        const outcome = removal === undefined ? {} : deliveryIn(room, removal);
        // Only a deletion the network turned down is worth a word.
        return outcome.delivery === "failed"
            ? {
                  delivery: "failed",
                  problem: `It may still show on the network${outcome.problem ? `. ${outcome.problem}` : ""}`,
              }
            : {};
    }
    return deliveryIn(room, e.replacingEvent()?.getId() ?? e.getId() ?? "");
}

/** How a message relates to the person, for Activity. */
export function aboutMe(room: Room, e: MatrixEvent, me: string): About {
    if (isLocked(e) || e.isRedacted()) return {};
    const to = repliedTo(e);
    const names = namesIn(contentOf(e), eventBody(e), me, to !== undefined);
    const thread = threadIn(e);
    return {
        ...(to === undefined ? {} : { to }),
        ...(thread === undefined ? {} : { thread }),
        ...(to !== undefined && room.findEventById(to)?.getSender() === me ? { answers: true } : {}),
        ...(names ? { names } : {}),
    };
}

/** Reads an event as a message. `quick` skips the parts a chat list preview doesn't need. */
export function toMessage(room: Room, e: MatrixEvent, me: string, quick = false): Message {
    const id = e.getId() ?? "";
    const senderId = e.getSender() ?? "";
    const mine = senderId === me;
    const picture = mine ? undefined : pictureOfMember(room.getMember(senderId));
    const message: Message = {
        id,
        chatId: room.roomId,
        senderId,
        senderName: mine ? "You" : nameOf(room, senderId, obj(e.getContent())),
        ...(picture ? { senderPicture: picture } : {}),
        mine,
        at: moment(e.getTs()),
        body: eventBody(e),
        ...(mine ? outcomeIn(room, e) : {}),
    };
    if (e.isRedacted()) return message;
    const end = disappears(e);
    if (end) message.disappears = end;
    if (e.replacingEvent()?.isDecryptionFailure()) message.outdated = true;
    else if (e.replacingEvent()) message.edited = true;
    if (quick) return message;
    if (message.body.kind === "poll") message.body = countVotes(room, e, message.body, me);
    const links = isLocked(e) ? [] : linkInfos(contentOf(e), message.body);
    if (links.length) message.links = links;
    const to = repliedTo(e);
    if (to) message.replyTo = replyIn(room, to, me);
    const thread = threadIn(e);
    if (thread) message.thread = thread;
    const reactions = reactionsIn(room, id, me);
    if (reactions.length) message.reactions = reactions;
    return message;
}
