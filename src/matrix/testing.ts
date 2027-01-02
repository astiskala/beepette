/** @file Rooms for tests, built with the library's own classes and invented people. Nothing here reaches a server. */

import { createCipheriv, createHash, createHmac, randomBytes } from "node:crypto";
import * as sdk from "matrix-js-sdk";
import type { MatrixClient, Room } from "matrix-js-sdk";
import loglevel from "loglevel";
import type { Json } from "../beeper/formats.ts";

/** The person whose account it is. */
export const ME = "@me:beeper.com";
/** Someone on a network, as the bridge brings them in. */
export const FRIEND = "@whatsapp_1:beeper.local";
/** The bridge's own account. */
export const BOT = "@whatsappbot:beeper.local";
/** Someone from another server, whose word counts for nothing. */
export const STRANGER = "@stranger:elsewhere.example";
/** The chat that tests use unless they name another. */
export const CHAT = "!chat:beeper.local";

/** A client for tests, which can't reach anything unless it is given a way to. */
export function testClient(fetchFn: typeof fetch = () => Promise.reject(new Error("offline"))): MatrixClient {
    const none = () => undefined;
    const quiet = { trace: none, debug: none, info: none, warn: none, error: none, getChild: () => quiet };
    return sdk.createClient({
        baseUrl: "https://matrix.example",
        userId: ME,
        deviceId: "TEST",
        accessToken: "invented",
        fetchFn,
        logger: quiet,
        scheduler: new sdk.MatrixScheduler(undefined, () => null),
        // Without one, the library reaches for localStorage.
        store: new sdk.MemoryStore(),
    });
}

// Rooms log through the library's shared logger.
for (const l of Object.values(loglevel.getLoggers())) {
    l.methodFactory = () => () => undefined;
    l.setLevel("silent", false);
}

/** How many events were made, which gives each an id of its own. */
let count = 0;
/** One event as the server sends it. Later ones get later times unless told otherwise. */
export const raw = (type: string, sender: string, content: Json, more: Json = {}): Json => {
    count++;
    return {
        event_id: `$${count}`,
        room_id: CHAT,
        origin_server_ts: 1_000_000 + count * 1000,
        type,
        sender,
        content,
        ...more,
    };
};
/** An event with a text message. */
export const text = (sender: string, body: string, more: Json = {}): Json =>
    raw("m.room.message", sender, { msgtype: "m.text", body, ...more });
/** An event that sets something about a room. */
export const state = (type: string, content: Json, key = "", sender = BOT): Json =>
    raw(type, sender, content, { state_key: key });
/** An event that makes someone a member of a room. */
export const member = (id: string, displayname: string, more: Json = {}): Json =>
    state("m.room.member", { membership: "join", displayname, ...more }, id, id);
/** An event with which a bridge links a room to a network. */
export const bridged = (network = "whatsapp", name = "WhatsApp"): Json =>
    state(
        "m.bridge",
        { bridgebot: BOT, protocol: { id: network, displayname: name }, "com.beeper.room_type.v2": "dm" },
        "bridge",
    );

/** Another person on Beeper. */
export const PEER = "@noor:beeper.com";
/** The start of a chat between two people on Beeper, which no bridge has a part in. */
export const native = (): Json[] => [
    state("m.room.create", {}, "", PEER),
    state("m.room.power_levels", { users: { [PEER]: 100, [ME]: 100 } }, "", PEER),
    member(PEER, "Noor Haddad"),
    member(ME, "Me Myself"),
];

/** The members of an invented chat with one other person. */
export const people = (): Json[] => [
    member(ME, "Me Myself"),
    member(FRIEND, "Dana Reyes"),
    member(BOT, "WhatsApp bridge"),
];

/** A joined chat holding these events. State events describe the chat, and the rest are its timeline. */
export async function testRoom(client: MatrixClient, events: Json[], id = CHAT): Promise<Room> {
    const room = new sdk.Room(id, client, ME, { pendingEventOrdering: sdk.PendingEventOrdering.Chronological });
    room.updateMyMembership("join");
    client.store.storeRoom(room);
    await receive(room, events);
    return room;
}

/** Adds events to a room, as if they came with a sync. */
export async function receive(room: Room, events: Json[]): Promise<void> {
    const made = events.map((e) => new sdk.MatrixEvent({ ...e, room_id: room.roomId }));
    const [states, timeline] = [made.filter((e) => e.isState()), made.filter((e) => !e.isState())];
    room.getLiveTimeline().getState(sdk.EventTimeline.FORWARDS)?.setStateEvents(states);
    await room.addLiveEvents(timeline, { addToState: false });
    room.recalculate();
}

/** Locks data the way the specification says, without the app's own code. */
export function lockFloe(plain: Buffer) {
    const key = randomBytes(32);
    const params = Buffer.from("00000000100000000020", "hex");
    const iv = randomBytes(32);
    const kdf = (k: Buffer, purpose: Buffer, length: number) =>
        createHmac("sha384", k)
            .update(Buffer.concat([params, iv, purpose, Buffer.from([1])]))
            .digest()
            .subarray(0, length);
    const message = kdf(key, Buffer.from("MESSAGE_KEY:"), 48);
    const dek = kdf(message, Buffer.concat([Buffer.from("DEK:"), Buffer.alloc(8)]), 32);
    const room = 4096 - 32;
    const count = Math.max(1, Math.ceil(plain.length / room));
    const body = Array.from({ length: count }, (_, i) => {
        const part = plain.subarray(i * room, (i + 1) * room);
        const nonce = randomBytes(12);
        const last = i === count - 1;
        const aad = Buffer.alloc(9);
        aad.writeBigUInt64BE(BigInt(i));
        aad[8] = last ? 1 : 0;
        const c = createCipheriv("aes-256-gcm", dek, nonce).setAAD(aad);
        const head = Buffer.alloc(4);
        head.writeUInt32BE(last ? part.length + 32 : 0xffffffff);
        return Buffer.concat([head, nonce, c.update(part), c.final(), c.getAuthTag()]);
    });
    const header = Buffer.concat([params, iv, kdf(key, Buffer.from("HEADER_TAG:"), 32)]);
    return { key: new Uint8Array(key), header: new Uint8Array(header), body: new Uint8Array(Buffer.concat(body)) };
}

/** The parts of a short file as they appear in a message. */
export function floeFile(text: string) {
    const { key, header, body } = lockFloe(Buffer.from(text));
    const plain = (b: Uint8Array) =>
        Buffer.from(b)
            .toString("base64")
            .replace(/={1,2}$/, "");
    return {
        key: plain(key),
        header: plain(header),
        body,
        sha256: plain(createHash("sha256").update(body).digest()),
    };
}
