/** @file An invented account with bridged chats on the test server, and what its tests do as the people around it. */

import { isNoise } from "../browsers.ts";
import { PROXY_PORT, SYNAPSE } from "../servers.ts";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import * as sdk from "matrix-js-sdk";
import type { MatrixClient } from "matrix-js-sdk";
import type { GeneratedSecretStorageKey } from "matrix-js-sdk/lib/crypto-api";
import type { Logger } from "matrix-js-sdk/lib/logger";
import loglevel from "loglevel";

/** Does nothing, in place of the library's log. */
const none = () => undefined;
const quiet: Logger = { trace: none, debug: none, info: none, warn: none, error: none, getChild: () => quiet };

for (const l of Object.values(loglevel.getLoggers())) {
    l.methodFactory = () => none;
    l.setLevel("silent", false);
}

/** Test rooms use event types the library has no types for. */
type Loose = never;
/** Parsed JSON, whose fields can hold anything. */
type Json = Record<string, unknown>;

/** The account and the people around it. Each test file makes one of its own. */
export interface World {
    user: string;
    password: string;
    recoveryKey: string;
    /** The account owner's other device, standing in for Beeper's own app. */
    owner: MatrixClient;
    /** The person at the far end of every chat. */
    friend: MatrixClient;
    bridge: MatrixClient;
    chats: { whatsapp: string; signal: string; basic: string; merged: string };
}

/** Registers an account and connects it, with encryption. */
async function join(name: string, tag: string, callbacks = {}): Promise<MatrixClient> {
    const r = await fetch(`${SYNAPSE}/_matrix/client/v3/register`, {
        method: "POST",
        body: JSON.stringify({ username: name + tag, password: `pw-${name}`, auth: { type: "m.login.dummy" } }),
    });
    const who = (await r.json()) as { user_id: string; device_id: string; access_token: string };
    const client = sdk.createClient({
        baseUrl: SYNAPSE,
        userId: who.user_id,
        deviceId: who.device_id,
        accessToken: who.access_token,
        logger: quiet,
        cryptoCallbacks: callbacks,
    });
    await client.initRustCrypto({ useIndexedDB: false });
    return client;
}

/**
 * Signs someone in on a device that has run out of the keys others need to reach it, as a phone that was put away years
 * ago has.
 */
export async function forgottenDevice({ user, password }: { user: string; password: string }): Promise<string> {
    const r = await fetch(`${SYNAPSE}/_matrix/client/v3/login`, {
        method: "POST",
        body: JSON.stringify({ type: "m.login.password", identifier: { type: "m.id.user", user }, password }),
    });
    const who = (await r.json()) as { user_id: string; device_id: string; access_token: string };
    const isListed = Promise.withResolvers<undefined>();
    const client = sdk.createClient({
        baseUrl: SYNAPSE,
        userId: who.user_id,
        deviceId: who.device_id,
        accessToken: who.access_token,
        logger: quiet,
        fetchFn: async (input, init) => {
            const isUpload = String(input instanceof Request ? input.url : input).endsWith("/keys/upload");
            if (!isUpload || typeof init?.body !== "string") return fetch(input, init);
            const { device_keys } = JSON.parse(init.body) as Json;
            const answer = await fetch(input, { ...init, body: JSON.stringify({ device_keys }) });
            if (device_keys) isListed.resolve(undefined);
            return answer;
        },
    });
    await client.initRustCrypto({ useIndexedDB: false });
    void start(client).catch(() => undefined);
    await isListed.promise;
    client.stopClient();
    return who.device_id;
}

/** Starts to receive, and waits for the first sync. */
const start = async (client: MatrixClient) => {
    const ready = new Promise((r) => client.once(sdk.ClientEvent.Sync, r));
    await client.startClient({ initialSyncLimit: 20 });
    await ready;
};

/** Makes a chat with the friend, as the bridge of a network would. With a kind other than `dm` it is a group. */
export async function bridged(
    { owner, friend, bridge }: Pick<World, "owner" | "friend" | "bridge">,
    { name, network, features = {}, kind = "dm" }: { name: string; network: string; features?: object; kind?: string },
): Promise<string> {
    const bot = bridge.getSafeUserId();
    const { room_id } = await owner.createRoom({
        name,
        preset: sdk.Preset.PrivateChat,
        invite: [friend.getSafeUserId(), bot],
        power_level_content_override: { state_default: 0 },
        initial_state: [
            { type: "m.room.encryption", state_key: "", content: { algorithm: "m.megolm.v1.aes-sha2" } },
            {
                type: "m.bridge",
                state_key: "bridge",
                content: {
                    bridgebot: bot,
                    protocol: { id: network.toLowerCase(), displayname: network },
                    "com.beeper.bridge_name": network.toLowerCase(),
                    "com.beeper.room_type.v2": kind,
                },
            },
            { type: "com.beeper.room_features", state_key: "bridge", content: features },
        ],
    });
    await friend.joinRoom(room_id);
    await bridge.joinRoom(room_id);
    return room_id;
}

/** Makes an account with verified keys and a backup, and a few bridged chats. Every name is invented. */
export async function createWorld(): Promise<World> {
    const tag = `${Date.now().toString(36)}${randomBytes(3).toString("hex")}`;
    const secret: { key?: GeneratedSecretStorageKey } = {};
    const owner = await join("owner", tag, {
        getSecretStorageKey: ({ keys }: { keys: object }) =>
            Promise.resolve([Object.keys(keys)[0], secret.key?.privateKey]),
    });
    const friend = await join("friend", tag);
    const bridge = await join("bridge", tag);
    await start(owner);
    const crypto = owner.getCrypto();
    if (!crypto) throw new Error("No encryption");
    const key = await crypto.createRecoveryKeyFromPassphrase();
    secret.key = key;
    await crypto.bootstrapCrossSigning({
        authUploadDeviceSigningKeys: async (send) => {
            const identifier = { type: "m.id.user", user: owner.getSafeUserId() };
            await send({ type: "m.login.password", identifier, password: "pw-owner" });
        },
    });
    await crypto.bootstrapSecretStorage({
        createSecretStorageKey: () => Promise.resolve(key),
        setupNewSecretStorage: true,
        setupNewKeyBackup: true,
    });
    await crypto.checkKeyBackupAndEnable();
    await start(friend);
    await start(bridge);

    const chat = (name: string, network: string, features: object) =>
        bridged({ owner, friend, bridge }, { name, network, features });
    const whatsapp = await chat("Dana (WhatsApp)", "WhatsApp", {
        reply: 2,
        thread: 2,
        max_text_length: 500,
        reaction: 2,
        edit: 2,
        edit_max_age: 900,
        delete: 2,
        poll: 2,
        poll_max_options: 12,
        formatting: { bold: 2, italic: 2, inline_code: 2, unordered_list: 2, inline_link: 1, user_link: 2 },
        file: {
            "m.image": { mime_types: { "image/png": 1, "image/jpeg": 2 }, caption: 2 },
            "fi.mau.gif": { mime_types: { "video/mp4": 2 }, caption: 2 },
            "m.sticker": { mime_types: { "image/png": 2 }, caption: -1 },
            "org.matrix.msc3245.voice": { mime_types: { "audio/ogg; codecs=opus": 2 }, caption: -1 },
            "m.file": { mime_types: { "*/*": 2 }, caption: 2 },
        },
    });
    const signal = await chat("Dana (Signal)", "Signal", { reply: 2 });
    const basic = await chat("Farid", "LinkedIn", {});
    const { room_id: merged } = await owner.createRoom({
        name: "Dana",
        preset: sdk.Preset.PrivateChat,
        creation_content: { type: "com.beeper.union", "com.beeper.union": true },
    });
    for (const id of [whatsapp, signal]) {
        await owner.sendStateEvent(merged, "m.space.child" as Loose, { via: ["localhost"] } as Loose, id);
    }
    const world: World = {
        user: `owner${tag}`,
        password: "pw-owner",
        recoveryKey: key.encodedPrivateKey ?? "",
        owner,
        friend,
        bridge,
        chats: { whatsapp, signal, basic, merged },
    };
    for (const id of [whatsapp, signal, basic]) await say(friend, id, "Hello there");
    return world;
}

/** Waits until `get` gives something, and returns it. Throws after `ms` milliseconds. */
export async function until<T>(what: string, get: () => T | undefined | false, ms = 15_000): Promise<T> {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) {
        const value = get();
        if (value !== undefined && value !== false) return value;
    }
    throw new Error(`Timed out: ${what}`);
}

/** Sends a text message, and returns its id. */
export async function say(client: MatrixClient, chatId: string, body: string): Promise<string> {
    const room = await until("room", () => client.getRoom(chatId) ?? undefined);
    await room.loadMembersIfNeeded();
    return (await client.sendTextMessage(chatId, body)).event_id;
}

/**
 * Waits until the backup holds this many keys. The owner's other device uploads the keys to old messages some seconds
 * after it gets them.
 */
export const backedUp = async (w: World, sessions: number): Promise<void> => {
    for (let i = 0; i < 100; i++) {
        // Asked directly, because the library answers from memory.
        const r = await fetch(`${SYNAPSE}/_matrix/client/v3/room_keys/version`, {
            headers: { Authorization: `Bearer ${w.owner.getAccessToken()}` },
        });
        if (((await r.json()) as { count: number }).count >= sessions) return;
        await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error("The keys were not backed up");
};

/** Sends the bridge's report about one message. */
export const report = (w: World, chatId: string, eventId: string, content: object) =>
    w.bridge.sendEvent(
        chatId,
        "com.beeper.message_send_status" as Loose,
        { network: "test", "m.relates_to": { rel_type: "m.reference", event_id: eventId }, ...content } as Loose,
    );

/** A message as the friend's app got it. */
export interface Received {
    id: string;
    text: unknown;
    replyTo: unknown;
}

/** What the friend's app got from the account owner in one chat, in order, decrypted. */
export const received = (w: World, chatId: string): Received[] =>
    (w.friend.getRoom(chatId)?.getLiveTimeline().getEvents() ?? [])
        .filter((e) => e.getSender() === w.owner.getSafeUserId() && !e.isState())
        .map((e) => ({
            id: e.getId() ?? "",
            text: e.isDecryptionFailure() ? "UNREADABLE" : (e.getContent().body as unknown),
            replyTo: e.replyEventId,
        }));

/** The newest events from the account owner that this check accepts, decrypted, with everything in them. */
export const eventFrom = (w: World, chatId: string, ok: (e: sdk.MatrixEvent) => boolean) =>
    (w.friend.getRoom(chatId)?.getLiveTimeline().getEvents() ?? []).findLast(
        (e) => e.getSender() === w.owner.getSafeUserId() && ok(e),
    );

/** Downloads a file as it is on the server. */
const download = async (client: MatrixClient, address: string): Promise<Uint8Array> => {
    const r = await fetch(`${SYNAPSE}/_matrix/client/v1/media/download/${address.slice("mxc://".length)}`, {
        headers: { Authorization: `Bearer ${client.getAccessToken()}` },
    });
    return new Uint8Array(await r.arrayBuffer());
};

/** Unlocks an attachment with its published format (A256CTR), without the app's own code. */
export async function openFile(client: MatrixClient, file: Json): Promise<Buffer> {
    const { url, key, iv, hashes } = file as {
        url: string;
        key: { k: string };
        iv: string;
        hashes: { sha256: string };
    };
    const data = await download(client, url);
    const sum = createHash("sha256")
        .update(data)
        .digest("base64")
        .replace(/={1,2}$/, "");
    if (sum !== hashes.sha256) throw new Error("Wrong hash");
    const d = createDecipheriv("aes-256-ctr", Buffer.from(key.k, "base64url"), Buffer.from(iv, "base64"));
    return Buffer.concat([d.update(data), d.final()]);
}

/** Sends a locked file the way another app would. */
export async function sendFile(
    client: MatrixClient,
    chatId: string,
    data: Buffer,
    content: Json,
    type = "m.room.message",
): Promise<string> {
    const key = randomBytes(32);
    const iv = Buffer.concat([randomBytes(8), Buffer.alloc(8)]);
    const c = createCipheriv("aes-256-ctr", key, iv);
    const locked = new Uint8Array(Buffer.concat([c.update(data), c.final()]));
    const r = await fetch(`${SYNAPSE}/_matrix/media/v3/upload`, {
        method: "POST",
        headers: { Authorization: `Bearer ${client.getAccessToken()}`, "Content-Type": "application/octet-stream" },
        body: locked,
    });
    const { content_uri: url } = (await r.json()) as { content_uri: string };
    const plain = (b: Buffer) => b.toString("base64").replace(/={1,2}$/, "");
    const file = {
        v: "v2",
        url,
        key: { kty: "oct", alg: "A256CTR", ext: true, key_ops: ["encrypt", "decrypt"], k: key.toString("base64url") },
        iv: plain(iv),
        hashes: { sha256: plain(createHash("sha256").update(locked).digest()) },
    };
    const sent = await client.sendEvent(chatId, type as Loose, { ...content, file } as Loose);
    return sent.event_id;
}

/** What the account keeps about one chat, as the owner's other device sees it. */
export const roomData = (w: World, chatId: string, type: string): Record<string, unknown> =>
    w.owner.getRoom(chatId)?.getAccountData(type)?.getContent() ?? {};

/** A picture of one dot, put on the server as it is. */
export async function uploadPicture(client: MatrixClient): Promise<string> {
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const data = new Blob([Buffer.from(png, "base64")], { type: "image/png" });
    return (await client.uploadContent(data)).content_uri;
}

/**
 * Whether a browser only reports a request that was broken off on purpose. Tests do that, and so does a reload, and
 * each browser has its own words for it. Firefox blames the service worker for the app's own files. A file that really
 * can't load still fails the tests, as the app needs them all.
 */
export const isBroken = (problem: string): boolean =>
    isNoise(problem) ||
    problem.startsWith("Failed to load resource") ||
    problem.includes("A ServiceWorker intercepted the request and encountered an unexpected error") ||
    (problem.includes(`127.0.0.1:${PROXY_PORT}/`) &&
        /Cross-Origin Request Blocked|due to access control checks/.test(problem));
