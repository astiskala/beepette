/**
 * @file Signing in, and the connection of a signed-in account: the client, encryption, verification and what is saved
 * along the way. Loaded only once the saved chats are on screen, because the Matrix library is large.
 */

import { fault } from "../source/health.ts";
import * as sdk from "matrix-js-sdk";
import type { Logger } from "matrix-js-sdk/lib/logger";
import loglevel from "loglevel";
import { CryptoEvent, decodeRecoveryKey } from "matrix-js-sdk/lib/crypto-api";
import type { MatrixClient } from "matrix-js-sdk";
import type { Bookmark } from "../domain/bookmarks.ts";
import type { Queued } from "../domain/outbox.ts";
import type { Verification } from "../source/source.ts";
import type { Vault } from "../storage/vault.ts";
import { Bookmarks } from "./bookmarks.ts";
import { guardedFetch, newGuard } from "./guard.ts";
import { FILE } from "./leftovers.ts";
import type { SearchDesk } from "./messageIndex.ts";
import { Pictures } from "./pictures.ts";
import { smallOf } from "./queue.ts";
import { callDesk } from "./remoteDesk.ts";
import type { Saved } from "./saved.ts";
import { CANT_SAVE, MatrixSource } from "./source.ts";
import { EncryptedSyncStore } from "./syncStore.ts";

/** What signing in gives, which is all that is needed to connect again. */
export interface Credentials {
    userId: string;
    deviceId: string;
    accessToken: string;
    /** The only server the token may go to. */
    homeserver: string;
}

const DEVICE_NAME = "Beepette";
/** Names the records that hold profile pictures. */
const PICTURE = "picture:";
/**
 * How the names of the encryption library's databases start. The vault erases everything that starts with "beepette-".
 */
const CRYPTO_DB = "beepette-crypto";
/** A request without an answer counts as unknown after this long, in milliseconds. */
const REQUEST_LIMIT = 60_000;
/** Does nothing with what it is given. */
const none = () => undefined;
/** The library logs chat and user ids, so nothing it says reaches the console. */
const silent: Logger = { trace: none, debug: none, info: none, warn: none, error: none, getChild: () => silent };
for (const l of Object.values(loglevel.getLoggers())) {
    // Loggers made later copy this from their parent.
    l.methodFactory = () => none;
    l.setLevel("silent", false);
}

/** Puts an error from the server into words for the person. Never includes an address or an id. */
function explain(e: unknown): Error {
    if (e instanceof sdk.MatrixError) {
        if (e.errcode === "M_FORBIDDEN") return new Error("That username or password isn't right.");
        if (e.errcode === "M_LIMIT_EXCEEDED")
            return new Error("Too many attempts. Wait a few minutes, then try again.");
        return new Error(`Beeper answered with an error (${e.errcode ?? e.httpStatus ?? "unknown"}). Try again.`);
    }
    if (e instanceof sdk.ConnectionError)
        return new Error("Can't reach Beeper. Check your connection, then try again.");
    return e instanceof Error ? e : new Error("Something went wrong. Try again.");
}

/** Exchanges a username and password for a session of this browser's own. */
export async function passwordSignIn(homeserver: string, user: string, password: string): Promise<Credentials> {
    const client = sdk.createClient({
        baseUrl: homeserver,
        fetchFn: guardedFetch(homeserver, newGuard()),
        // Without one, the library reaches for localStorage.
        store: new sdk.MemoryStore(),
        logger: silent,
    });
    const identifier =
        user.includes("@") && !user.startsWith("@")
            ? { type: "m.id.thirdparty", medium: "email", address: user }
            : { type: "m.id.user", user };
    try {
        const r = await client.loginRequest({
            type: "m.login.password",
            identifier,
            password,
            initial_device_display_name: DEVICE_NAME,
        });
        return { userId: r.user_id, deviceId: r.device_id, accessToken: r.access_token, homeserver };
    } catch (e) {
        throw explain(e);
    }
}

/** Starts the search worker, with a key it can use but not read. */
function openDesk(vault: Vault): SearchDesk | undefined {
    if (typeof Worker === "undefined") return undefined;
    const worker = new Worker(new URL("./search.worker.ts", import.meta.url), { type: "module" });
    const { port1, port2 } = new MessageChannel();
    worker.postMessage(vault.key, [port2]);
    const broken = new AbortController();
    // The worker answers for its own errors, so this only means that it couldn't be loaded.
    worker.addEventListener("error", () => broken.abort());
    const desk = callDesk(port1, { broken: broken.signal });
    return { ...desk, close: () => desk.close().finally(() => worker.terminate()) };
}

/** The connection to the homeserver: the client, its guard, and everything that is saved along the way. */
export class Connection {
    private readonly guard = newGuard();
    private key: { id: string; bytes: Uint8Array<ArrayBuffer> } | undefined;
    private readonly client: MatrixClient;
    private readonly store: EncryptedSyncStore;
    private readonly desk: SearchDesk | undefined;
    private readonly marks: Bookmarks;
    private stopped = false;
    private saves = true;
    readonly source: MatrixSource;

    constructor(
        homeserver: string,
        private readonly who: Credentials,
        private readonly vault: Vault,
        saved: Saved | undefined,
        private readonly on: {
            verification: (v: Verification) => void;
            changed: () => void;
            /** Beeper ended the session. Nothing more is sent or received. */
            ended: () => void;
        },
    ) {
        this.desk = openDesk(vault);
        this.marks = new Bookmarks({
            read: () => vault.get<Bookmark[]>("bookmarks"),
            write: (bookmarks) => vault.put({ bookmarks }),
        });
        this.source = new MatrixSource(
            saved,
            on.changed,
            this.guard,
            {
                saveOutbox: (items) => vault.put({ outbox: items }),
                putFile: (id, file) => vault.putFile(FILE + id, file),
                getFile: (id) => vault.getFile(FILE + id),
                dropFile: (id) => vault.put({ [FILE + id]: undefined }),
            },
            this.desk,
            new Pictures({
                read: (name) => vault.getFile(PICTURE + name),
                write: (name, picture) => vault.putFile(PICTURE + name, picture),
            }),
            undefined,
            this.marks,
        );
        this.store = new EncryptedSyncStore(vault);
        this.store.onSaved = (ok) => {
            this.saves = ok;
            if (this.source.snapshot().status.kind === "live") this.upToDate();
        };
        this.client = sdk.createClient({
            baseUrl: homeserver,
            fetchFn: guardedFetch(homeserver, this.guard),
            store: this.store,
            localTimeoutMs: REQUEST_LIMIT,
            // The library would repeat a message by itself after a lost connection. The outbox decides that instead.
            scheduler: new sdk.MatrixScheduler(undefined, () => null),
            logger: silent,
            userId: who.userId,
            deviceId: who.deviceId,
            accessToken: who.accessToken,
            cryptoCallbacks: {
                getSecretStorageKey: ({ keys }) =>
                    Promise.resolve(this.key && keys[this.key.id] ? [this.key.id, this.key.bytes] : null),
            },
        });
        this.client.on(sdk.HttpApiEvent.SessionLoggedOut, () => {
            // Every request that was under way says so, and so does signing out itself.
            if (this.ended()) return;
            this.quiet("Beeper ended this session");
            this.on.ended();
        });
    }

    /** Whether signing out has begun, after which nothing may start any more. */
    private ended(): boolean {
        return this.guard.ended.signal.aborted;
    }

    /** Reads what was saved, sets up encryption and starts to sync. */
    async start(): Promise<void> {
        const [storageKey, queued] = await Promise.all([
            this.vault.cryptoStoreKey(),
            this.vault.get<Queued[]>("outbox"),
            this.store.load(),
        ]);
        if (this.ended()) return;
        this.source.outbox.restore(queued ?? []);
        // Files whose message is gone, for example after a crash between the two.
        void this.vault
            .sweep(FILE, new Set(queued?.flatMap((q) => [q.id, smallOf(q.id)].map((id) => FILE + id))))
            .catch(none);
        try {
            await this.client.initRustCrypto({ cryptoDatabasePrefix: CRYPTO_DB, storageKey });
        } catch (error) {
            if (!this.ended()) fault("crypto");
            throw error;
        }
        if (this.ended()) {
            this.client.stopClient();
            return;
        }
        let ready = false;
        this.client.on(sdk.ClientEvent.Sync, (state) => {
            if (this.ended()) return;
            if ((state === sdk.SyncState.Prepared || state === sdk.SyncState.Syncing) && !ready) {
                ready = true;
                this.source.attach(this.client);
                void this.checkVerified();
            }
            if (state === sdk.SyncState.Syncing) this.upToDate();
            else if (state === sdk.SyncState.Prepared || state === sdk.SyncState.Catchup)
                this.source.setStatus({ kind: "connecting", text: "Catching up" });
            else if (state === sdk.SyncState.Reconnecting || state === sdk.SyncState.Error)
                this.source.setStatus({ kind: "offline", text: "Offline. Trying again" });
        });
        this.client.on(CryptoEvent.KeysChanged, () => void this.checkVerified());
        const token = await this.store.getSavedSyncToken();
        if (this.ended()) return;
        if (!token) this.source.setStatus({ kind: "connecting", text: "Getting your chats" });
        await this.client.startClient({ initialSyncLimit: 1, lazyLoadMembers: true, disablePresence: true });
    }

    /** Shows that the chats are current, or that they can't be saved. */
    private upToDate(): void {
        const text = this.saves ? "Up to date" : CANT_SAVE;
        this.source.setStatus({ kind: "live", text });
    }

    /** Checks whether the account has verified this browser, and allows sending only then. */
    private async checkVerified(): Promise<boolean> {
        if (this.ended()) return false;
        const status = await this.client.getCrypto()?.getDeviceVerificationStatus(this.who.userId, this.who.deviceId);
        const verified = status?.crossSigningVerified ?? false;
        if (this.source.snapshot().changes === "ended") return false;
        this.on.verification(verified ? "done" : "needed");
        // Bridges may ignore messages from a browser the account hasn't verified, so sending waits for that.
        this.source.setChanges(verified ? "on" : "unverified");
        return verified;
    }

    /** Signs this browser with the account's existing identity. Never creates or replaces keys. */
    async verify(text: string): Promise<void> {
        const c = this.client.getCrypto();
        if (!c) throw new Error("Encryption is still starting. Try again in a moment.");
        const status = await c.getCrossSigningStatus();
        if (!status.publicKeysOnDevice || !status.privateKeysInSecretStorage)
            throw new Error("This account has no identity that a recovery key can unlock. Nothing was changed.");
        const [id, info] = (await this.client.secretStorage.getKey()) ?? [];
        if (!id || !info) throw new Error("This account has no recovery key.");
        let bytes: Uint8Array<ArrayBuffer>;
        try {
            bytes = decodeRecoveryKey(text.replace(/-/g, " "));
        } catch {
            throw new Error("That isn't a complete recovery key. Check for missing or mistyped characters.");
        }
        if (!(await this.client.secretStorage.checkKey(bytes, info)))
            throw new Error("That recovery key doesn't match this account.");
        this.key = { id, bytes };
        this.guard.signature = true;
        try {
            await c.bootstrapCrossSigning({});
            // Without a backup, older messages stay locked, and each one says so.
            await c.loadSessionBackupPrivateKeyFromSecretStorage().catch(none);
        } catch (e) {
            throw explain(e);
        } finally {
            this.guard.signature = false;
            bytes.fill(0);
            this.key = undefined;
        }
        for (let i = 0; i < 10; i++) {
            await c.getUserDeviceInfo([this.who.userId], true);
            if (await this.checkVerified()) return;
            await new Promise((r) => setTimeout(r, 1000));
        }
        throw new Error("The signature was sent, but this browser doesn't show as verified yet. Reload the page.");
    }

    /**
     * Stops receiving, for when the storage is gone. What the server sends from here on is not saved, so that it comes
     * again.
     */
    stop(): void {
        this.stopped = true;
        this.quiet("Opening your chats again");
    }

    /**
     * Ends the connection. Nothing new starts, and what is under way is cut off. A message that had left stays in
     * doubt.
     */
    private quiet(text: string): void {
        this.source.end(text);
        this.client.stopClient();
        this.guard.ended.abort();
    }

    /** Writes everything that still waits to be saved. */
    async flush(): Promise<void> {
        if (this.stopped) return;
        await Promise.all([this.store.flush(), this.desk?.flush(), this.marks.flush()]);
    }

    /** Lets go of the storage, after which nothing more is saved. */
    async close(): Promise<void> {
        this.stopped = true;
        await this.desk?.close().catch(none);
    }

    /**
     * Signs this browser out at the server and closes the search index. Returns false if the server could not be told.
     */
    async signOut(): Promise<boolean> {
        this.quiet("Signing out");
        const told = await this.client.logout(true).then(
            () => true,
            () => false,
        );
        // The saved data can't be deleted while the worker holds on to it.
        await this.close();
        return told;
    }
}
