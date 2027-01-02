/**
 * @file Reads and writes the event formats Beeper adds to Matrix. Pure functions over plain data. Sources are listed in
 * docs/protocol.md. Every reader treats its input as untrusted.
 */

import {
    BEEPER,
    type ChatTimer,
    type Delivery,
    type Network,
    type Role,
    type Route,
    type Spot,
} from "../domain/types.ts";

import { hueOf } from "../domain/text.ts";

/** A JSON object with nothing known about its fields. */
export type Json = Record<string, unknown>;

/** Reads an unknown value as an object. Anything else counts as an empty one. */
export const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});
/** Reads an unknown value as text. Empty text and anything else give undefined. */
export const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);
/** Reads an unknown value as a finite number, or gives undefined. */
export const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** What a room is for: messages, a group of merged chats, or something that isn't a conversation. */
export type RoomKind = "chat" | "merged" | "space";

/** Tells what a room is for from the event that made it. */
export function roomKind(create: Json): RoomKind {
    if (create.type === "com.beeper.union") return "merged";
    if (create.type === "com.beeper.local") return "chat";
    // A room with any other type isn't a conversation. Beeper keeps reminders, bookmarks and the like in typed rooms.
    return str(create.type) || create["com.beeper.label"] === true ? "space" : "chat";
}

/** A server's name or address, with or without a port. */
const HOST = /^(?:\[[\da-f:.]+\]|[\w.-]+)(?::\d{1,5})?$/i;
/** Whether a child event names servers to reach the room through, which is what links the two. */
const isRoute = (via: unknown): boolean =>
    Array.isArray(via) && via.length > 0 && via.every((host) => typeof host === "string" && HOST.test(host));

/** The chats that a merged chat holds. Only a populated routing list links a child to it. */
export const mergedMembers = (children: { id: string; content: Json }[]): string[] =>
    children.filter(({ id, content }) => id && isRoute(content.via)).map((c) => c.id);

/** One state event of a room. */
export interface StateRecord {
    type: string;
    key: string;
    sender: string;
    content: Json;
}

/** What the event that made a room says, if the person made it. */
const ownCreate = (state: StateRecord[], me: string): Json | undefined =>
    state.find((e) => e.type === "m.room.create" && e.sender === me)?.content;

/** Whether a merged chat has the form Beeper makes. Anything else is only read, never changed. */
export function isFamiliarMerge(state: StateRecord[], me: string): boolean {
    const create = ownCreate(state, me);
    return !!create && roomKind(create) === "merged" && create["com.beeper.union"] === true && isPlain(state, me);
}

/** Whether a label has the form Beeper makes. Anything else is only read, never changed. */
export function isFamiliarLabel(state: StateRecord[], me: string): boolean {
    const create = ownCreate(state, me);
    return !!create && !!labelIn(create, {}) && isPlain(state, me);
}

/** Whether a room that lists chats is still in use, holds nobody else, and links its chats in the known way. */
function isPlain(state: StateRecord[], me: string): boolean {
    return state.every(({ type, key, content }) => {
        if (type === "m.room.tombstone") return false;
        if (type === "m.room.member") return key === me || content.membership !== "join";
        return type !== "m.space.child" || content.via === undefined || isRoute(content.via);
    });
}

/** The same record with the chat linked, or no longer linked. Unknown fields stay. */
export const linkedChild = (content: Json, host: string): Json => ({ ...content, via: [host] });
/** The content that unlinks a chat, keeping every field but the servers. */
export const unlinkedChild = (content: Json): Json =>
    Object.fromEntries(Object.entries(content).filter(([field]) => field !== "via"));

/** The request that makes a merged chat holding these records. */
export const newMerge = (records: Omit<StateRecord, "sender">[]): Json => ({
    preset: "private_chat",
    visibility: "private",
    creation_content: { type: "com.beeper.union", "com.beeper.union": true },
    initial_state: records.map(({ type, key, content }) => ({ type, state_key: key, content })),
});

/** The request that asks a bridge for a direct chat. The person needs the rights to hand the room to the bridge. */
export const newDirect = (personId: string, encrypted: boolean): Json => ({
    preset: "trusted_private_chat",
    is_direct: true,
    invite: [personId],
    ...(encrypted
        ? {
              initial_state: [
                  { type: "m.room.encryption", state_key: "", content: { algorithm: "m.megolm.v1.aes-sha2" } },
              ],
          }
        : {}),
});

/** `com.beeper.feature_flags`: how many merged chats the plan allows. One, if it doesn't say or makes no sense. */
export function mergeLimit(flags: Json | undefined): number {
    const features = obj(flags?.features);
    const stated = obj(features.desktop)["max-merge-chats"] ?? obj(features["*"])["max-merge-chats"];
    const limit = typeof stated === "string" && stated.trim() ? num(Number(stated)) : num(stated);
    if (limit === -1) return Infinity;
    return limit !== undefined && Number.isInteger(limit) && limit >= 0 ? limit : 1;
}

/** Identifies Beeper's own room for message removal records. */
export function isRemovalRecordRoom(
    name: unknown,
    topic: unknown,
    creatorAuthored: boolean,
    hasBridge: boolean,
): boolean {
    return (
        creatorAuthored &&
        !hasBridge &&
        name === "Removed from Beeper" &&
        typeof topic === "string" &&
        topic.replace(/\.$/, "") === "This room is for storing message removal records generated by your Beeper client"
    );
}

/** What a room's bridge event says about the network and account behind it. */
export interface BridgeRecord {
    /** False if it only gives the network a name, which proves nothing. */
    certain: boolean;
    networkId: string;
    name: string;
    bot?: string;
    group: boolean;
    /** Someone new wrote, and the person hasn't accepted yet. */
    request: boolean;
    /** What a chat list rule can name, the narrowest first: a server on the network, then the network. */
    places: string[];
    /** Which of the person's accounts there the chat belongs to. Groups they share have none. */
    login?: string;
}

/** The Google Messages bridge marks each chat as SMS or RCS, but it is one connection, and a chat can move between them. */
const networkIdFrom = (id: string): string => id.replace(/^gmessages-(?:sms|rcs)$/, "gmessages");

/** Reads `m.bridge` state, newest first. An empty record means the bridge has gone. */
export function bridgeRecords(events: { at: number; content: Json }[]): BridgeRecord[] {
    return [...events]
        .toSorted((a, b) => b.at - a.at)
        .flatMap(({ content }) => {
            const protocol = obj(content.protocol);
            const id = str(protocol.id);
            const name = str(protocol.displayname) ?? id;
            if (!name) return [];
            const type = str(content["com.beeper.room_type.v2"]) ?? str(content["com.beeper.room_type"]);
            const bot = str(content.bridgebot);
            const bridge = str(content["com.beeper.bridge_name"]);
            const server = str(obj(content.network).id);
            const login = str(obj(content.channel)["fi.mau.receiver"]);
            return [
                {
                    certain: id !== undefined,
                    networkId: networkIdFrom(id ?? name),
                    name,
                    ...(bot ? { bot } : {}),
                    // Bridges name the type of a direct chat, and leave it out for an ordinary group.
                    group: type !== "dm",
                    request: obj(content.channel)["com.beeper.message_request"] === true,
                    places: bridge ? [...(server ? [`${bridge}.${server}`] : []), bridge] : [],
                    ...(login ? { login } : {}),
                },
            ];
        });
}

/** Stands in for a bridge's record in a chat between Matrix accounts, where Beeper's own server is the network. */
export const nativeRecord = (group: boolean): BridgeRecord => ({
    certain: true,
    networkId: BEEPER,
    name: "Beeper",
    group,
    request: false,
    places: [],
});

/** `com.beeper.chat_list_rules`: networks and servers the person keeps out of the inbox. */
export function hiddenByRule(rules: Json, places: string[], group: boolean): boolean {
    const visibility = obj(rules.visibility);
    const rule = places.map((p) => str(visibility[p])).find((r) => r !== undefined);
    return rule === "none" || (rule === "dmOnly" && group);
}

/**
 * Works out which account a chat goes through, from its bridge records with the newest first.
 * A bridge can rename itself, so ids decide whether the records agree. The accounts they name must agree too. An older
 * record may name none, but if the newest one doesn't, it is open which it is.
 */
export function routeOf(records: BridgeRecord[]): Route {
    const [first] = records;
    if (!first || !records.every((r) => r.certain)) return { state: "unknown" };
    if (new Set(records.map((r) => r.networkId)).size > 1) {
        return { state: "conflict", names: [...new Set(records.map((r) => r.name))].toSorted() };
    }
    const logins = new Set(records.flatMap((r) => r.login ?? []));
    if (logins.size > 1 || (logins.size && !first.login)) return { state: "conflict", names: [first.name] };
    return { state: "clear", accountId: first.networkId };
}

/** Tells a person from the user themself and from the bots that networks and bridges add. */
export function roleOf(userId: string, me: string, member: Json, bots: string[]): Role {
    if (userId === me) return "self";
    if (member["com.beeper.bridge.is_bridge_bot"] === true || bots.includes(userId)) return "bridge bot";
    return member["com.beeper.bridge.is_network_bot"] === true ? "network bot" : "person";
}

/** `com.beeper.mute`: the time it ends in milliseconds, or -1 for never. */
export function isMuted(mute: Json): boolean {
    const until = num(mute.muted_until) ?? 0;
    return until < 0 || until > Date.now();
}
/** The content that mutes a chat for good, or lifts that. */
export const mute = (on: boolean): Json => (on ? { muted_until: -1 } : {});

/** The newest message that could bring a chat back from the archive. */
export interface Newest {
    at: number;
    /** `com.beeper.hs.order`, the server's own ordering. */
    order?: number;
}

/** `com.beeper.inbox.done`: archived until something newer arrives, or until marked unread later. */
export function isArchived(
    done: Json,
    newest: Newest | undefined,
    unread: boolean,
    marked: { unread: boolean; at: number | undefined },
): boolean {
    // The lowest number stands for a chat with no known message, so any history loaded later would look new.
    const order = done.at_order === Number.MIN_SAFE_INTEGER ? undefined : num(done.at_order);
    const at = num(done.updated_ts);
    if (order === undefined && at === undefined) return false;
    const reopened = marked.at !== undefined && at !== undefined ? marked.at > at : order === undefined;
    if (marked.unread && reopened) return false;
    if (order !== undefined && newest?.order !== undefined) return order >= newest.order;
    if (at !== undefined && newest) return at >= newest.at && (order !== undefined || !unread);
    return !unread;
}

/** The state event that holds a chat's timer for disappearing messages. */
export const TIMER = "com.beeper.disappearing_timer";
/** The event that asks the bridge to accept a message request. */
export const ACCEPT = "com.beeper.accept_message_request";
/** The event that asks the bridge to delete a chat for the person. */
export const DELETE_CHAT = "com.beeper.delete_chat";
/** When a timer starts to run, as Beeper writes it and as the app does. */
export const TIMER_TYPES = { after_send: "sending", after_read: "reading" } as const;

/** The record of a chat's timer. Without one, messages stay. */
export const timerContent = (timer: ChatTimer | undefined): Json =>
    timer ? { type: timer.from === "sending" ? "after_send" : "after_read", timer: timer.seconds * 1000 } : {};

/** Failures that leave open whether the message arrived. Bridges give the first when the network answers too late. */
const NO_ANSWER = ["m.event_too_old", "m.bridge_unavailable"];

/** `com.beeper.message_send_status`, sent by the bridge about one of the person's own messages. */
export function deliveryOf(status: Json): Delivery | undefined {
    switch (status.status) {
        case "SUCCESS":
            return Array.isArray(status.delivered_to_users) && status.delivered_to_users.length ? "delivered" : "sent";
        case "PENDING":
            return "sending";
        case "FAIL_RETRIABLE":
        case "FAIL_PERMANENT":
            return NO_ANSWER.includes(str(status.reason) ?? "") ? "unknown" : "failed";
        default:
            return undefined;
    }
}

/** Networks by the start of their id or name, with the name, the two letters and the hue to show. */
const KNOWN: [RegExp, string, string, number][] = [
    [/^whatsapp/i, "WhatsApp", "Wa", 150],
    [/^signal/i, "Signal", "Si", 262],
    [/^telegram/i, "Telegram", "Te", 232],
    [/^(gmessages|google ?messages)/i, "Google Messages", "Gm", 205],
    [/^googlechat/i, "Google Chat", "Gc", 145],
    [/^(facebook|messenger)/i, "Messenger", "Me", 300],
    [/^instagram/i, "Instagram", "In", 10],
    [/^linkedin/i, "LinkedIn", "Li", 245],
    [/^discord/i, "Discord", "Di", 280],
    [/^slack/i, "Slack", "Sl", 340],
    [/^(twitter|x$)/i, "X", "X", 90],
    [/^wechat/i, "WeChat", "We", 130],
];

/** Finds the name, the two letters and the hue to show for a network, by its id first and then its name. */
export function networkFrom(id: string, name: string): Network {
    const known = KNOWN.find(([re]) => re.test(id)) ?? KNOWN.find(([re]) => re.test(name));
    if (known) return { id, name: known[1], short: known[2], hue: known[3] };
    const letters = Array.from(name.replaceAll(/[^\p{L}\p{N}]/gu, ""));
    return {
        id,
        name,
        short: (letters[0] ?? "?").toLocaleUpperCase() + (letters[1] ?? "").toLocaleLowerCase(),
        hue: hueOf(id),
    };
}

/** `com.beeper.action_message`: the bridge tells of a call. Undefined for anything else. */
export function callIn(content: Json): { video: boolean } | undefined {
    const action = obj(content["com.beeper.action_message"]);
    return action.type === "call" ? { video: action.call_type === "video" } : undefined;
}

/** The last moment a date can hold. */
const LATEST = 8.64e15;

/**
 * A message's time, moved into the range that a date can hold. Anyone can put any number there, and showing one no date
 * can hold is an error.
 */
export const moment = (ms: number): number => Math.min(LATEST, Math.max(0, ms || 0));

/** `com.beeper.disappearing_timer`: the end is certain only when the time runs from sending. */
export function disappearing(content: Json, sentAt: number): { at?: number } | undefined {
    const { type, timer } = obj(content["com.beeper.disappearing_timer"]);
    if (!str(type)) return undefined;
    const ms = num(timer);
    // Without a believable end, only that it disappears is known.
    return type === "after_send" && ms !== undefined && ms >= 0 && sentAt + ms <= LATEST ? { at: sentAt + ms } : {};
}

/** Where a location message points: `geo:59.911,10.757`, perhaps with more after it. */
export function placeIn(uri: unknown): Spot | undefined {
    const [, a, b] = /^geo:(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:[,;]|$)/.exec(str(uri) ?? "") ?? [];
    const [lat, long] = [Number(a), Number(b)];
    return Math.abs(lat) <= 90 && Math.abs(long) <= 180 ? { lat, long } : undefined;
}

/** The content of a message that shares a place, with words for apps that can't show a map. */
export const locationContent = (text: string, { lat, long }: Spot): Json => ({
    msgtype: "m.location",
    body: text,
    geo_uri: `geo:${lat},${long}`,
});

/** A time to come back to something. Zero and times no date can hold mean none. */
const dueTime = (v: unknown): number | undefined => {
    const at = num(v);
    return at !== undefined && at > 0 && at < LATEST ? at : undefined;
};

/** `com.beeper.message_reminder`, as Beeper Desktop makes it for one message. */
export function reminderIn(content: Json): { chatId: string; messageId: string; at: number } | undefined {
    const to = obj(content["com.beeper.relates_to"]);
    const [chatId, messageId, at] = [str(to.room_id), str(to.event_id), dueTime(content.remind_at_ms)];
    if (to.rel_type !== "com.beeper.message_reminder" || !chatId || !messageId || at === undefined) return undefined;
    return { chatId, messageId, at };
}

/** `com.beeper.chats.snoozed`. Beeper empties it when the person ends the snooze. */
export const snoozedIn = (content: Json): number | undefined => dueTime(content.snoozed_until_ms);

/** Beeper Desktop offers this many colours, counted from 0. */
const LABEL_COLOURS = 12;

/** A label is a space with a mark of its own. */
export function labelIn(create: Json, color: Json): { colour?: number } | undefined {
    if (create.type !== "m.space" || create["com.beeper.label"] !== true) return undefined;
    const colour = num(color.color_index);
    const known = colour !== undefined && Number.isInteger(colour) && colour >= 0 && colour < LABEL_COLOURS;
    return known ? { colour } : {};
}
