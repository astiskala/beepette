/**
 * @file Every request the Matrix library makes passes through `decide`. Reading is allowed, but a change that isn't
 * listed here never leaves the browser. Each rule needs a source and a row under "Permitted requests" in
 * docs/protocol.md.
 */

import { obj, type ACCEPT, type DELETE_CHAT, type Json } from "../beeper/formats.ts";
import type { POLL, VOTE } from "../beeper/polls.ts";

/** Whether a request may leave, or why not. */
export type Decision = { allow: true } | { allow: false; reason: string };

/** Something that is on its way into a chat now: a message, a reaction, a vote, or a request to its bridge. */
export interface Sending {
    chatId: string;
    type:
        | "m.room.encrypted"
        | "m.room.message"
        | "m.sticker"
        | "m.reaction"
        | typeof POLL
        | typeof VOTE
        | typeof ACCEPT
        | typeof DELETE_CHAT;
    /** The request has left the browser, so the message may have been sent. */
    left: boolean;
    /** Why it may no longer go, asked at the last moment. */
    stop: Check;
}

/** Gives the reason something may not leave, if there is one. */
export type Check = () => string | undefined;

/** One request to a bridge, exactly as it will leave, so that nothing about it can change on the way. */
export interface BridgeCall {
    path: string;
    query: string;
    body: string | undefined;
    /** Why it may no longer go, asked at the last moment. */
    stop: Check;
}

/** What may be sent right now. Whoever wants to make a change says so here first. */
export interface GuardState {
    /** True only while the person is verifying this browser. */
    signature: boolean;
    /** The account whose devices may receive emoji verification traffic during an attempt. */
    emojiUser?: string;
    /** Called with the id of an emoji verification once the server has this browser's word that it is done. */
    emojiDone?: (transactionId: unknown) => void;
    /** True once this browser is verified. Nothing may be sent or changed before that. */
    changes: boolean;
    /** By transaction id. A message can only go to the chat it was written for. */
    sending: Map<string, Sending>;
    /** The bodies of files a message is uploading now, with a last check for each. No other file may leave. */
    uploading: Map<unknown, Check>;
    /** The messages and reactions the person is deleting now, with a last check for each. */
    removing: Map<string, Check>;
    /** The settings of chats the person is changing now, named by `settingOf`, with a last check for each. */
    setting: Map<string, Check>;
    /** The chats whose people are being told now that the person is typing, with a last check for each. */
    typing: Map<string, Check>;
    /** The people the person is starting a chat with now, with a last check for each. */
    starting: Map<string, Check>;
    /** The requests to a bridge that the person is making now. Each may leave once. */
    bridging: Set<BridgeCall>;
    /**
     * Steps of the merge, split or change to a label that the person asked for, named by `mergeStep`. Leaving a failed
     * new chat is one too.
     */
    merging: Set<string>;
    /** Aborted when this page is done with the account. Cuts off what is under way, and nothing follows. */
    ended: AbortController;
}

/**
 * Lets something past the guard while it runs. The permission ends with it, unless another for the same thing has taken
 * its place.
 */
export async function allowing<K, V, T>(now: Map<K, V>, key: K, value: V, run: () => Promise<T>): Promise<T> {
    now.set(key, value);
    try {
        return await run();
    } finally {
        if (now.get(key) === value) now.delete(key);
    }
}

/** Lets one step or call past the guard while it runs. */
export async function during<K, T>(now: Set<K>, step: K, run: () => Promise<T>): Promise<T> {
    now.add(step);
    try {
        return await run();
    } finally {
        now.delete(step);
    }
}

/** A guard that lets nothing be changed yet. */
export const newGuard = (): GuardState => ({
    signature: false,
    changes: false,
    sending: new Map(),
    uploading: new Map(),
    removing: new Map(),
    setting: new Map(),
    typing: new Map(),
    starting: new Map(),
    bridging: new Set(),
    merging: new Set(),
    ended: new AbortController(),
});

/**
 * How long the first sync may take, in milliseconds. The server can go quiet for minutes while it gathers a big
 * account.
 */
const FIRST_SYNC = 10 * 60_000;

/**
 * An address of the client API, with what comes after its version. The inbox that Beeper added keeps its prefix, so
 * that rules can name it.
 */
const CLIENT = /^\/_matrix\/client\/(?:r0|v1|v3|unstable(?:\/(?!com\.beeper\.inbox)[^/]+)?)(\/.*)$/;
/** Deleting an event, whose id is captured. */
const REDACT = /^\/rooms\/[^/]+\/redact\/([^/]+)\/[^/]+$/;
/** Downloading a file. */
const DOWNLOAD = /^\/_matrix\/client\/v1\/media\/download\/[^/]+\/[^/]+$/;
/** Uploading a file. */
const UPLOAD = "/_matrix/media/v3/upload";
/** Linking a chat to a merged one or a label, or unlinking it. Captures the ids of both rooms. */
const CHILD = /^\/rooms\/([^/]+)\/state\/m\.space\.child\/([^/]+)$/;
/** Leaving a room, or forgetting it. Captures its id and which of the two. */
const LEAVE = /^\/rooms\/([^/]+)\/(leave|forget)$/;
/** Changing a setting of a chat, or who is in it. Captures the chat, and the setting or the person. */
const SETTING =
    /^\/rooms\/([^/]+)\/state\/(?:(com\.beeper\.disappearing_timer|m\.room\.name|m\.room\.topic)|(m\.room\.member)\/([^/]+))$/;
/** Telling a chat that the person is typing. Captures its id. */
const TYPING = /^\/rooms\/([^/]+)\/typing\/[^/]+$/;
/** Sending an event. Captures the chat, the type and the transaction id. */
const SEND = /^\/rooms\/([^/]+)\/send\/([^/]+)\/([^/]+)$/;

/**
 * To-device traffic the encryption library needs. None of it is visible in a chat. `m.room_key.withheld` tells a device
 * that it gets no key, for example because it ran out of the keys that others need to reach it. The library sends it
 * before the message, which can't leave without it.
 */
const TO_DEVICE = ["m.room.encrypted", "m.secret.request", "m.room_key_request", "m.room_key.withheld", "m.dummy"];

/** The error code of a request that was stopped here, so that Beeper isn't blamed for it. */
export const STOPPED = "APP.BEEPETTE.STOPPED";

/** To-device verification events used by the SDK's SAS exchange, including a cancellation to devices that lose the race. */
const EMOJI_EVENTS = ["request", "start", "accept", "key", "mac", "done", "cancel"].map(
    (step) => `m.key.verification.${step}`,
);

/** Telling the other device that this one is done with the emoji verification. */
const EMOJI_DONE = /^\/sendToDevice\/m\.key\.verification\.done\/[^/]+$/;

/** Takes note of a request that the server accepted, if it ends an emoji verification. */
function sent(rest: string, body: unknown, state: GuardState): void {
    if (!state.emojiDone || !EMOJI_DONE.test(rest) || typeof body !== "string") return;
    // It goes to one device, or says the same to each.
    const [devices] = Object.values(obj(obj(JSON.parse(body)).messages));
    const [content] = Object.values(obj(devices));
    state.emojiDone(obj(content).transaction_id);
}

/** The verification exchange may go only to devices of the signed-in account. */
function toDevice(type: string, state: GuardState, body: unknown): boolean {
    if (TO_DEVICE.includes(type)) return true;
    if (state.emojiUser === undefined || !EMOJI_EVENTS.includes(type) || typeof body !== "string") return false;
    const content: unknown = JSON.parse(body);
    const [user, ...others] = Object.keys(obj(obj(content).messages));
    return user === state.emojiUser && others.length === 0;
}

/** Allowed from the start, because signing in and encryption need them. */
const POST_ALLOWED = [
    /^\/login$/, // sign in
    /^\/logout$/, // sign out this device
    /^\/keys\/upload$/, // publish this device's own keys
    /^\/keys\/query$/, // look up device keys
    /^\/keys\/claim$/, // start an encrypted session
    /^\/user\/[^/]+\/filter$/, // save a sync filter
];

/** Allowed in a verified browser, besides sending. */
const CHANGES: [string, RegExp][] = [
    // Archive, read and unread.
    ["PUT", /^\/com\.beeper\.inbox\/user\/[^/]+\/rooms\/[^/]+\/inbox_state$/],
    // An empty marker moves a chat out of the archive.
    ["PUT", /^\/user\/[^/]+\/rooms\/[^/]+\/account_data\/com\.beeper\.inbox\.done$/],
    // Mute and unmute one chat.
    ["PUT", /^\/user\/[^/]+\/rooms\/[^/]+\/account_data\/com\.beeper\.mute$/],
    ["PUT", /^\/pushrules\/global\/room\/[^/]+$/],
    ["DELETE", /^\/pushrules\/global\/room\/[^/]+$/],
    // Pins and low priority.
    ["PUT", /^\/user\/[^/]+\/rooms\/[^/]+\/tags\/m\.(favourite|lowpriority)$/],
    ["DELETE", /^\/user\/[^/]+\/rooms\/[^/]+\/tags\/m\.(favourite|lowpriority)$/],
    // The order of the pins.
    ["PUT", /^\/user\/[^/]+\/account_data\/com\.beeper\.favourites_order$/],
    // Adds keys to the existing backup, so other devices can read what was sent from here.
    ["PUT", /^\/room_keys\/keys$/],
];

/** Where Beeper passes requests on to its bridges. */
const BRIDGES = "/_matrix/client/unstable/com.beeper.bridge/";
/** A request to a bridge. Captures what it asks for. */
const BRIDGE = /^[a-z0-9][a-z0-9_-]*\/_matrix\/provision\/v3\/(.+)$/;
/** What may be read from a bridge. Its address holds more, such as signing in to a network. */
const BRIDGE_READS = /^(?:capabilities|logins|contacts|resolve_identifier\/[^/]+)$/;
/**
 * What a bridge may be asked to do. Searching and viewing change nothing, but searching tells the network what was
 * typed.
 */
const BRIDGE_CALLS = /^(?:search_users|viewing_chat\/[^/]+|create_dm\/[^/]+|create_group\/group)$/;

/** The address of a bridge, or nothing if its name could lead elsewhere. */
export function bridgeAddress(name: string): string | undefined {
    const address = `${name}/_matrix/provision/v3`;
    return BRIDGE.test(`${address}/x`) ? BRIDGES + address : undefined;
}

/** Decides about a request to a bridge. One that does something is used up here, so a repeat can't do it twice. */
function toBridge(m: string, path: string, state: GuardState, body: unknown, query: string): Decision {
    const what = BRIDGE.exec(path.slice(BRIDGES.length))?.[1] ?? "";
    if (m === "GET" && BRIDGE_READS.test(what)) return { allow: true };
    const call = [...state.bridging].find((c) => c.path === path && c.query === query && c.body === body);
    if (m !== "POST" || !BRIDGE_CALLS.test(what) || !state.changes || !call || call.stop() !== undefined) {
        return refuse(m, "ask a bridge");
    }
    state.bridging.delete(call);
    return { allow: true };
}

/** Decides whether one request may leave, by its method, its address, its body and what is allowed now. */
export function decide(method: string, path: string, state: GuardState, body?: unknown, query = ""): Decision {
    const m = method.toUpperCase();
    return path.startsWith(BRIDGES) ? toBridge(m, path, state, body, query) : toServer(m, path, state, body);
}

/** Decides about a request to the Matrix server itself. */
function toServer(m: string, path: string, state: GuardState, body: unknown): Decision {
    const rest = CLIENT.exec(path)?.[1]?.replace(/\/$/, "");
    if (m === "GET" && path.startsWith("/_matrix/client/")) return { allow: true };
    if (m === "POST" && path === UPLOAD) return uploads(body, state) ? { allow: true } : refuse(m, "upload a file");
    if (rest === undefined) return refuse(m, "an unknown address");
    const allowed =
        (m === "POST" && POST_ALLOWED.some((re) => re.test(rest))) ||
        (m === "POST" && state.signature && rest === "/keys/signatures/upload") ||
        (m === "PUT" && toDevice(/^\/sendToDevice\/([^/]+)\/[^/]+$/.exec(rest)?.[1] ?? "", state, body)) ||
        (state.changes && changes(m, rest, state, body));
    return allowed ? { allow: true } : refuse(m, describe(rest));
}

/** Whether these exact bytes may be uploaded: someone said so, and nothing speaks against it now. */
function uploads(body: unknown, state: GuardState): boolean {
    const stop = state.uploading.get(body);
    return state.changes && stop !== undefined && stop() === undefined;
}

/** What a verified browser may do. */
const changes = (method: string, rest: string, state: GuardState, body: unknown): boolean =>
    CHANGES.some(([m, re]) => m === method && re.test(rest)) ||
    (method === "PUT" && sendingFor(rest, state) !== undefined) ||
    (method === "PUT" &&
        (asked(REDACT, rest, state.removing) || sets(rest, state) || asked(TYPING, rest, state.typing))) ||
    starts(method, rest, state, body) ||
    state.merging.has(mergeStep(method, rest, body) ?? "");

/** Whether a request makes a new room that invites the one person who was asked for, and does nothing else. */
function starts(method: string, rest: string, state: GuardState, body: unknown): boolean {
    if (method !== "POST" || rest !== "/createRoom" || !state.starting.size || typeof body !== "string") return false;
    const room = JSON.parse(body) as { invite?: unknown[]; preset?: unknown; initial_state?: Json[] };
    const [personId] = room.invite ?? [];
    const stop = typeof personId === "string" ? state.starting.get(personId) : undefined;
    const plain =
        Object.keys(room).every((k) => ["preset", "is_direct", "invite", "initial_state"].includes(k)) &&
        room.preset === "trusted_private_chat" &&
        (room.initial_state ?? []).every((e) => e.type === "m.room.encryption");
    return plain && room.invite?.length === 1 && stop !== undefined && stop() === undefined;
}

/** Whether a new room is closed to everyone else, as a merged chat has to be. */
function isPrivate(body: unknown): boolean {
    if (typeof body !== "string") return false;
    const { preset, visibility, ...more } = JSON.parse(body) as Json;
    return preset === "private_chat" && visibility === "private" && !("invite" in more) && !("invite_3pid" in more);
}

/** Names a request that makes, changes or ends a merged chat or changes a label, with the rooms it touches. */
function mergeStep(method: string, rest: string, body: unknown): string | undefined {
    if (method === "POST" && rest === "/createRoom") return isPrivate(body) ? "create" : undefined;
    const [, room, child] = (method === "PUT" ? CHILD.exec(rest) : null) ?? [];
    if (room && child) return `child ${decodeURIComponent(room)} ${decodeURIComponent(child)}`;
    const [, left, how] = (method === "POST" ? LEAVE.exec(rest) : null) ?? [];
    return left && how ? `${how} ${decodeURIComponent(left)}` : undefined;
}

/** What this request was announced as, if the chat and type are the same, it may still go and it hasn't left before. */
function sendingFor(rest: string, state: GuardState): Sending | undefined {
    const [, chatId, type, id] = (SEND.exec(rest) ?? []).map(decodeURIComponent);
    const entry = state.sending.get(id ?? "");
    return entry && entry.chatId === chatId && entry.type === type && !entry.left && !entry.stop() ? entry : undefined;
}

/** Names one setting of one chat. For a membership it takes the person it is about. */
export const settingOf = (chatId: string, type: string, person = ""): string => `${chatId} ${type} ${person}`;

/** Whether the person is changing this setting of this chat, and may still. */
function sets(rest: string, state: GuardState): boolean {
    const [, chatId, type, member, person] = (SETTING.exec(rest) ?? []).map((x?: string) => x && decodeURIComponent(x));
    const stop = chatId && state.setting.get(settingOf(chatId, type ?? member ?? "", person));
    return !!stop && stop() === undefined;
}

/** Whether the person asked for this, for the chat or message in the address, and it may still go. */
function asked(address: RegExp, rest: string, now: Map<string, Check>): boolean {
    const id = address.exec(rest)?.[1];
    const stop = id === undefined ? undefined : now.get(decodeURIComponent(id));
    return stop !== undefined && stop() === undefined;
}

/** Turns a request down, with a reason that holds no ids or text. */
const refuse = (method: string, what: string): Decision => ({ allow: false, reason: `${method} ${what}` });

/** Names the kind of request without including room, user or event identifiers. */
function describe(rest: string): string {
    const kinds: [RegExp, string][] = [
        [/\/send\//, "send a message"],
        [/\/redact\//, "delete a message"],
        [/\/receipt\//, "mark as read"],
        [/\/read_markers$/, "mark as read"],
        [/\/typing\//, "typing notice"],
        [/^\/createRoom$/, "create a room"],
        [/\/(leave|forget)$/, "leave a room"],
        [/\/state\//, "change chat settings"],
        [/\/account_data\//, "change account data"],
        [/\/tags\//, "change pins"],
        [/inbox_state/, "change archive state"],
        [/^\/room_keys\//, "upload key backup"],
        [/^\/keys\/device_signing/, "replace account identity"],
        [/^\/keys\/signatures/, "sign a device"],
        [/^\/pushers/, "change push"],
        [/^\/account\//, "change account"],
        [/^\/logout\/all$/, "sign out every device"],
        [/^\/sendToDevice\//, "other device message"],
    ];
    return kinds.find(([re]) => re.test(rest))?.[1] ?? "other change";
}

/** What cuts a request off: the end of the session, except for signing out, and whatever limit it came with. */
function signalFor(url: URL, leaving: boolean, state: GuardState, given: AbortSignal | null | undefined): AbortSignal {
    // The library gives up on any sync after 80 seconds, but a big account's first one can take longer.
    const firstSync = url.pathname.endsWith("/sync") && !url.searchParams.has("since");
    const limit = firstSync ? AbortSignal.timeout(FIRST_SYNC) : given;
    return AbortSignal.any([...(leaving ? [] : [state.ended.signal]), ...(limit ? [limit] : [])]);
}

/** A `fetch` that only lets listed requests through, and only to the homeserver. */
export function guardedFetch(
    homeserver: string,
    state: GuardState,
    onRefused: (reason: string) => void = () => undefined,
    inner: typeof fetch = (...a) => globalThis.fetch(...a),
): typeof fetch {
    const origin = new URL(homeserver).origin;
    return async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input.toString());
        // Telling the server that this device signs out is the one thing left to do at the end.
        const leaving = CLIENT.exec(url.pathname)?.[1] === "/logout";
        if (!leaving) state.ended.signal.throwIfAborted();
        const method = init?.method ?? (input instanceof Request ? input.method : "GET");
        const verdict: Decision =
            url.origin === origin
                ? decide(method, url.pathname, state, init?.body, url.search)
                : { allow: false, reason: "a different server" };
        if (!verdict.allow) {
            onRefused(verdict.reason);
            return new Response(JSON.stringify({ errcode: STOPPED, error: `Beepette refused: ${verdict.reason}` }), {
                status: 403,
                headers: { "Content-Type": "application/json" },
            });
        }
        const rest = CLIENT.exec(url.pathname)?.[1] ?? "";
        const entry = sendingFor(rest, state);
        // Stopped here, it certainly wasn't sent. A request cut off later leaves that open.
        if (entry && !navigator.onLine) throw new TypeError("offline");
        if (entry) entry.left = true;
        const options = { ...init, signal: signalFor(url, leaving, state, init?.signal) };
        const media = method.toUpperCase() === "GET" && DOWNLOAD.test(url.pathname);
        // Only downloads may redirect. The page policy limits where, and Fetch strips cross-origin authorization.
        if (media) return inner(input, { ...options, redirect: "follow", credentials: "omit", cache: "no-store" });
        const answer = await inner(input, { ...options, redirect: "error" });
        if (answer.ok) sent(rest, init?.body, state);
        return answer;
    };
}
