/**
 * @file Writes to the account: queued messages and their files, reactions, votes, deletions, and how chats are kept.
 * Every write tells the guard what it is about to do, and asks once more whether it may as the request leaves.
 */

import * as sdk from "matrix-js-sdk";
import type { MatrixClient, MatrixEvent, Room } from "matrix-js-sdk";
import { locationContent, mute, num, obj, TIMER, type ACCEPT, DELETE_CHAT, type Json } from "../beeper/formats.ts";
import { POLL, pollContent, VOTE, voteContent } from "../beeper/polls.ts";
import { UNSAVED, type Outcome, type Queued } from "../domain/outbox.ts";
import { peopleIn } from "../domain/mentions.ts";
import { toHtml } from "../domain/rich.ts";
import type { Media, Rich } from "../domain/types.ts";
import type { Organise } from "../source/source.ts";
import { allowing, STOPPED, type Check, type GuardState, type Sending } from "./guard.ts";
import { smallOf } from "./queue.ts";
import { fileContent, STICKER, upload, type Upload } from "./media.ts";
import { raw } from "./rawClient.ts";
import { mutedByOverride, timerIn } from "./rooms.ts";

/** Where Beeper keeps its own inbox endpoints. */
const INBOX = "/_matrix/client/unstable/com.beeper.inbox";

/** Stops a change for a reason the person can read. */
export class Blocked extends Error {}

/**
 * Whether a request ended without an answer. Firefox can hold one while it is offline, until it takes too long and is
 * cut off.
 */
export const isCutOff = (e: unknown): boolean =>
    e instanceof sdk.ConnectionError || (e instanceof DOMException && ["AbortError", "TimeoutError"].includes(e.name));

/** What the person sees when Beeper turns something down. Never includes an address or an id. */
export function refusal(e: unknown): string {
    if (e instanceof Blocked) return e.message;
    if (e instanceof sdk.MatrixError) {
        if (e.errcode === STOPPED) return "Beepette stopped it before it was sent.";
        if (e.errcode === "M_FORBIDDEN") return "Beeper didn't allow it.";
        if (e.errcode === "M_TOO_LARGE") return "It's too big.";
        if (e.errcode === "M_UNKNOWN_TOKEN") return "This browser is signed out.";
        return "Beeper answered with an error.";
    }
    if (isCutOff(e)) return "Can't reach Beeper.";
    return "Something went wrong before it left this browser.";
}

/**
 * Whether the chat is encrypted. The server can leave that out of what it sends, so what the encryption library
 * remembers counts too, as it does when the library sends. Undefined means the two can't be squared with the chat.
 */
export async function isEncrypted(client: MatrixClient, room: Room): Promise<boolean | undefined> {
    if (room.hasEncryptionStateEvent()) return true;
    if (await client.getCrypto()?.isEncryptionEnabledInRoom(room.roomId)) return true;
    const locked = room
        .getLiveTimeline()
        .getEvents()
        .some((e) => e.getWireType() === "m.room.encrypted");
    return locked ? undefined : false;
}

/** Reads a stored file by its name. Undefined if it isn't there. */
type ReadFile = (id: string) => Promise<ArrayBuffer | undefined>;

/** What sending a queued message needs from the outside. */
interface Io {
    file: ReadFile;
    /** Asked again as the request leaves. */
    stop: Check;
    /** Saves the item with what was added to it. */
    keep: () => Promise<void>;
}

/** Uploads the smaller picture. The message can go without it, so a failure doesn't matter. */
async function prepareSmall(client: MatrixClient, item: Queued, to: Upload, file: ReadFile): Promise<void> {
    if (!item.small || item.uploadedSmall) return;
    const data = await file(smallOf(item.id)).catch(() => undefined);
    const pointer = data && (await upload(client, data, "image/jpeg", to).catch(() => undefined));
    if (pointer) Object.assign(item, { uploadedSmall: pointer } satisfies Partial<Queued>);
}

/** Uploads a queued message's file once. Nothing has been sent if this fails. */
async function prepare(
    client: MatrixClient,
    item: Queued,
    media: Media,
    to: Upload,
    { file, keep }: Omit<Io, "stop">,
): Promise<Outcome | undefined> {
    let data: ArrayBuffer | undefined;
    try {
        data = await file(item.id);
    } catch {
        return { kind: "rejected", reason: "The file couldn't be read from this browser's storage." };
    }
    if (!data) return { kind: "rejected", reason: "The file is no longer here. Delete this and attach it again." };
    try {
        const limit = (await client.getMediaConfig(true))["m.upload.size"];
        if (limit !== undefined && data.byteLength > limit) {
            return { kind: "rejected", reason: `Beeper accepts files up to ${Math.floor(limit / 1_048_576)} MB.` };
        }
        await prepareSmall(client, item, to, file);
        const pointer = await upload(client, data, media.mime, to);
        // The outbox saves this with the item, so another try doesn't upload it again.
        Object.assign(item, { uploaded: pointer } satisfies Partial<Queued>);
    } catch (e) {
        const reason = to.stop();
        if (reason) return { kind: "rejected", reason };
        if (e instanceof sdk.MatrixError && e.isRateLimitError()) {
            return { kind: "later", ms: Math.max(1000, e.getRetryAfterMs() ?? 5000) };
        }
        return { kind: "rejected", reason: `The file couldn't be uploaded. ${refusal(e)}` };
    }
    try {
        await keep();
    } catch {
        return { kind: "rejected", reason: UNSAVED };
    }
    const reason = to.stop();
    return reason ? { kind: "rejected", reason } : undefined;
}

/** A file uploaded before its chat was encrypted lies open on the server, so it can't go into a locked message. */
const isOpen = (pointer: Record<string, unknown> | undefined): boolean => pointer !== undefined && "url" in pointer;
const LOCKED_SINCE = "This chat became encrypted just now. Try again.";
const OPEN = "This chat became encrypted after the file was uploaded. Delete this and attach it again.";

/** Shown when it can't be told whether a chat is encrypted. */
export const UNSURE =
    "This chat holds encrypted messages, but Beeper doesn't say it is encrypted now. Reload and try again.";

/** The type of event a queued message goes as, if it isn't an ordinary message. */
const kindOf = (item: Queued) => {
    if (item.poll) return POLL;
    return item.file?.kind === "sticker" ? STICKER : undefined;
};

/** Sends one queued message. The guard holds the request to this chat and transaction, and asks `stop` as it leaves. */
export async function deliver(client: MatrixClient, guard: GuardState, item: Queued, io: Io): Promise<Outcome> {
    const room = client.getRoom(item.chatId);
    const allowed = () =>
        io.stop() ?? (room?.getMyMembership() === "join" ? undefined : "You're no longer in this chat.");
    const reason = allowed();
    if (reason || !room) return { kind: "rejected", reason: reason ?? "This chat is gone." };
    const encrypted = await isEncrypted(client, room);
    // Everything below can take a while, and the chat can become encrypted meanwhile.
    const stop = () => allowed() ?? (!encrypted && room.hasEncryptionStateEvent() ? LOCKED_SINCE : undefined);
    if (encrypted === undefined) return { kind: "rejected", reason: UNSURE };
    if (encrypted && (isOpen(item.uploaded) || isOpen(item.uploadedSmall))) return { kind: "rejected", reason: OPEN };
    if (item.file && !item.uploaded) {
        const stopped = await prepare(client, item, item.file, { guard, encrypt: encrypted, stop }, io);
        if (stopped) return stopped;
    }
    const kind = kindOf(item);
    const entry: Sending = {
        chatId: item.chatId,
        type: encrypted ? "m.room.encrypted" : (kind ?? "m.room.message"),
        left: false,
        stop,
    };
    const send = async () => {
        const earlier = pending(room, item.id);
        // Resending repeats the same encrypted event, so even its contents match the first try.
        if (earlier) await client.resendEvent(earlier, room);
        else await raw(client).sendEvent(item.chatId, kind ?? "m.room.message", contentOf(item, room), item.id);
    };
    try {
        await allowing(guard.sending, item.id, entry, send);
        return { kind: "accepted" };
    } catch (e) {
        const stopped = entry.left ? undefined : stop();
        return stopped ? { kind: "rejected", reason: stopped } : outcomeOf(e, entry.left);
    }
}

/**
 * The wait before another try when the connection was gone, in milliseconds. The outbox also waits until it is back.
 */
const RECONNECT = 1000;

/** Tells from an error whether a message may have left. When in doubt it is unknown, so it is never sent twice. */
function outcomeOf(e: unknown, left: boolean): Outcome {
    if (e instanceof sdk.MatrixError) {
        if (e.isRateLimitError()) return { kind: "later", ms: Math.max(1000, e.getRetryAfterMs() ?? 5000) };
        const status = e.httpStatus ?? 0;
        if (status >= 400 && status < 500 && status !== 408) return { kind: "rejected", reason: refusal(e) };
    }
    if (left) return { kind: "unknown" };
    return e instanceof sdk.ConnectionError
        ? { kind: "later", ms: RECONNECT }
        : { kind: "rejected", reason: refusal(e) };
}

/** The library's own copy of a message that didn't get through. */
const pending = (room: Room, id: string): MatrixEvent | undefined => {
    const event = room.getEventForTxnId(id);
    return event?.status === sdk.EventStatus.NOT_SENT ? event : undefined;
};

/** Drops the library's own copy of a message that didn't get through. */
function cancel(client: MatrixClient, chatId: string, id: string): void {
    const room = client.getRoom(chatId);
    const event = room && pending(room, id);
    if (event) client.cancelPendingEvent(event);
}

/** Drops what the library still holds of a queued message. */
export const forget = (client: MatrixClient, item: Queued): void => cancel(client, item.chatId, item.id);

/** Turns mentions into links to the people, which is how bridges find the person behind one. */
const linked = (nodes: Rich[]): Rich[] =>
    nodes.map((n) => {
        if (typeof n === "string") return n;
        const children = linked(n.children);
        if (n.tag !== "mention" || !n.person) return { ...n, children };
        return { tag: "a", href: `https://matrix.to/#/${encodeURIComponent(n.person)}`, children };
    });
/** Writes formatted text as the HTML that a message carries. */
const html = (rich: Rich[]): string => toHtml(linked(rich));

/** The fields that a formatted message has besides its plain words. */
const formatted = (rich: Rich[] | undefined) =>
    rich ? { format: "org.matrix.custom.html", formatted_body: html(rich) } : {};

/**
 * The ids of the people a message mentions. Always there, even for nobody, which stops other apps guessing from the
 * text.
 */
const mentioning = (ids: string[]) => ({ "m.mentions": ids.length ? { user_ids: ids } : {} });

/**
 * The field that makes a message disappear, for the apps that show it, if the chat has a timer. The bridge applies it
 * either way.
 */
function timerOf(room: Room): Json {
    const timer = timerIn(room);
    return timer ? { [TIMER]: timer } : {};
}

/** What a queued message answers. In a thread it also points at the message before, for apps that don't know threads. */
function relationOf({ thread, replyTo }: Queued): Json {
    if (thread) {
        return {
            "m.relates_to": {
                rel_type: "m.thread",
                event_id: thread.id,
                is_falling_back: true,
                "m.in_reply_to": { event_id: thread.last },
            },
        };
    }
    return replyTo ? { "m.relates_to": { "m.in_reply_to": { event_id: replyTo.id } } } : {};
}

/** The content of the event that carries a queued message. */
function contentOf(item: Queued, room: Room): Json {
    const ids = [...new Set(peopleIn(item.rich ?? []).map((p) => p.id))];
    const mentions = mentioning(ids);
    if (item.poll) return { ...pollContent(item.text, item.poll.options, item.poll.most), ...mentions };
    const small = item.small && item.uploadedSmall && { ...item.small, pointer: item.uploadedSmall };
    let words: Json = { msgtype: "m.text", body: item.text, ...formatted(item.rich) };
    if (item.file) {
        words = { ...fileContent(item.file, item.text, item.uploaded ?? {}, small), ...formatted(item.rich) };
    } else if (item.spot) words = locationContent(item.text, item.spot);
    if (item.edits) {
        return {
            ...words,
            // Shown by apps that don't know about edits.
            body: `* ${item.text}`,
            ...(item.rich ? { formatted_body: `* ${html(item.rich)}` } : {}),
            ...mentioning(ids.filter((id) => !item.told?.includes(id))),
            "m.new_content": { ...words, ...mentions },
            "m.relates_to": { rel_type: "m.replace", event_id: item.edits },
        };
    }
    return { ...words, ...mentions, ...relationOf(item), ...timerOf(room) };
}

/** Sends a reaction and returns its id. If it fails, the copy shown meanwhile goes away again. */
export async function react(
    client: MatrixClient,
    guard: GuardState,
    chatId: string,
    messageId: string,
    key: string,
    stop: Check,
): Promise<string> {
    const reason = stop();
    if (reason) throw new Blocked(reason);
    const id = `beepette-${crypto.randomUUID()}`;
    const entry: Sending = { chatId, type: "m.reaction", left: false, stop };
    const content = { "m.relates_to": { rel_type: sdk.RelationType.Annotation as const, event_id: messageId, key } };
    try {
        const send = () => client.sendEvent(chatId, sdk.EventType.Reaction, content, id);
        return (await allowing(guard.sending, id, entry, send)).event_id;
    } catch (e) {
        cancel(client, chatId, id);
        throw e;
    }
}

/** Replaces the person's vote in a poll. If it fails, the count shown meanwhile goes back. */
export const vote = (
    client: MatrixClient,
    guard: GuardState,
    chatId: string,
    pollId: string,
    answers: string[],
    check: Check,
): Promise<unknown> => signal(client, guard, chatId, VOTE, voteContent(pollId, answers), check);

/** Sends something that isn't a message, locked where the chat is. Resolves with its id. */
export async function signal(
    client: MatrixClient,
    guard: GuardState,
    chatId: string,
    type: typeof VOTE | typeof ACCEPT,
    content: Json,
    check: Check,
): Promise<string> {
    const room = client.getRoom(chatId);
    const encrypted = room ? await isEncrypted(client, room) : undefined;
    const stop = () => check() ?? (!encrypted && room?.hasEncryptionStateEvent() ? LOCKED_SINCE : undefined);
    const reason = stop() ?? (encrypted === undefined ? UNSURE : undefined);
    if (reason) throw new Blocked(reason);
    const id = `beepette-${crypto.randomUUID()}`;
    const entry: Sending = { chatId, type: encrypted ? "m.room.encrypted" : type, left: false, stop };
    try {
        const send = () => raw(client).sendEvent(chatId, type, content, id);
        return (await allowing(guard.sending, id, entry, send)).event_id;
    } catch (e) {
        cancel(client, chatId, id);
        throw e;
    }
}

/**
 * Asks the bridge to delete a chat, and returns the id of the request. It goes unencrypted even where messages are
 * encrypted, and holds none of their content. Where only admins may write, bridges let members send this type alone, and
 * the server can't see the type of an encrypted event.
 */
export async function requestDeletion(
    client: MatrixClient,
    guard: GuardState,
    chatId: string,
    content: { from_message_request?: true },
    stop: Check,
): Promise<string> {
    const reason = stop();
    if (reason) throw new Blocked(reason);
    const id = `beepette-${crypto.randomUUID()}`;
    const entry: Sending = { chatId, type: DELETE_CHAT, left: false, stop };
    // The library would encrypt it.
    const path = `/rooms/${encodeURIComponent(chatId)}/send/${DELETE_CHAT}/${id}`;
    const send = () => client.http.authedRequest<{ event_id: string }>(sdk.Method.Put, path, undefined, content);
    return (await allowing(guard.sending, id, entry, send)).event_id;
}

/** Deletes one of the person's own messages or reactions. */
export async function redact(
    client: MatrixClient,
    guard: GuardState,
    chatId: string,
    eventId: string,
    stop: Check,
): Promise<void> {
    const reason = stop();
    if (reason) throw new Blocked(reason);
    const id = `beepette-${crypto.randomUUID()}`;
    try {
        await allowing(guard.removing, eventId, stop, () => client.redactEvent(chatId, eventId, id));
    } catch (e) {
        cancel(client, chatId, id);
        throw e;
    }
}

/** Writes to Beeper's own endpoint for archive, read and unread. It stamps all three with one time. */
const inboxState = (client: MatrixClient, chatId: string, body: Record<string, unknown>) => {
    const [user, room] = [client.getSafeUserId(), chatId].map(encodeURIComponent);
    return client.http.authedRequest(sdk.Method.Put, `/user/${user}/rooms/${room}/inbox_state`, undefined, body, {
        prefix: INBOX,
    });
};

/** The last event of a chat, to mark it as read up to there. */
export interface NewestEvent {
    id: string;
    order?: number;
}

/**
 * The steps that mute a chat or lift that. The rule quiets the person's phone, and the record tells Beeper's apps and
 * the network. Beeper Desktop writes both.
 */
function muteSteps(client: MatrixClient, chatId: string, on: boolean): Step[] {
    const kind = sdk.PushRuleKind.RoomSpecific;
    const rule = async () => {
        if (on) await client.addPushRule("global", kind, chatId, { actions: [] });
        else {
            await client.deletePushRule("global", kind, chatId).catch((e: unknown) => {
                if (!(e instanceof sdk.MatrixError && e.httpStatus === 404)) throw e;
            });
        }
    };
    const record = () => raw(client).setRoomAccountData(chatId, "com.beeper.mute", mute(on));
    return [rule, record];
}

/** One request of a change that takes several. */
type Step = () => Promise<unknown>;

/** Runs the steps one after another. If a later one fails, the earlier ones stay, and the person has to know. */
async function runAll(steps: Step[]): Promise<void> {
    for (const [i, step] of steps.entries()) {
        try {
            await step();
        } catch (e) {
            throw i ? new Blocked(`Only a part of it was saved. ${refusal(e)}`) : e;
        }
    }
}

/** Applies one change to one chat. Each part is written only if it was asked for. */
export async function organise(
    client: MatrixClient,
    chatId: string,
    change: Organise,
    newest: NewestEvent | undefined,
): Promise<void> {
    const { archived, lowPriority, markedUnread, muted, pinned } = change;
    if (muted === false && mutedByOverride(client, chatId)) {
        throw new Blocked("It is muted by a rule set in another app. Change it there.");
    }
    const body: Record<string, unknown> = {};
    if (archived) body.done = newest?.order === undefined ? {} : { at_order: newest.order };
    if (markedUnread !== undefined) body.marked_unread = markedUnread;
    if (markedUnread === false && newest) body.read_markers = { "m.fully_read": newest.id, "m.read": newest.id };
    const steps: Step[] = [];
    if (Object.keys(body).length) steps.push(() => inboxState(client, chatId, body));
    if (archived === false) steps.push(() => raw(client).setRoomAccountData(chatId, "com.beeper.inbox.done", {}));
    if (muted !== undefined) steps.push(...muteSteps(client, chatId, muted));
    if (pinned !== undefined) {
        steps.push(() => tag(client, chatId, "m.favourite", pinned && { order: nextPin(client) }));
    }
    if (lowPriority !== undefined) steps.push(() => tag(client, chatId, "m.lowpriority", lowPriority && {}));
    await runAll(steps);
}

/** Sets a tag on a chat, or removes it. */
const tag = (client: MatrixClient, chatId: string, name: string, content: false | { order?: number }) =>
    content ? client.setRoomTag(chatId, name, content) : client.deleteRoomTag(chatId, name);

/** Halfway between the last pin and 1, so a new pin lands at the end and later ones still fit. */
function nextPin(client: MatrixClient): number {
    const orders = client.getRooms().flatMap((r) => num(obj(r.tags["m.favourite"]).order) ?? []);
    return (Math.min(1, Math.max(0, ...orders)) + 1) / 2;
}
