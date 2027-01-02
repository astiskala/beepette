/**
 * @file Signing in, and the connection of a signed-in account: the client, encryption, verification and what is saved
 * along the way. Loaded only once the saved chats are on screen, because the Matrix library is large.
 */

import { fault } from "../source/health.ts";
import * as sdk from "matrix-js-sdk";
import type { Logger } from "matrix-js-sdk/lib/logger";
import loglevel from "loglevel";
import { CryptoEvent, decodeRecoveryKey, type VerificationRequest } from "matrix-js-sdk/lib/crypto-api";
import { VerificationMethod } from "matrix-js-sdk/lib/types";
import type { MatrixClient } from "matrix-js-sdk";
import type { Queued } from "../domain/outbox.ts";
import type { CompareEmoji, Verification } from "../source/source.ts";
import type { Vault } from "../storage/vault.ts";
import { BackupKey } from "./backupKey.ts";
import { compareWithPeer } from "./emojiVerification.ts";
import { guardedFetch, newGuard } from "./guard.ts";
import { FILE } from "./leftovers.ts";
import type { SearchDesk } from "./messageIndex.ts";
import { Pictures } from "./pictures.ts";
import { smallOf } from "./queue.ts";
import { callDesk } from "./remoteDesk.ts";
import type { Saved } from "./saved.ts";
import { MatrixSource } from "./source.ts";
import { CANT_SAVE } from "./status.ts";
import { EncryptedSyncStore, syncOptions, trimmed } from "./syncStore.ts";

/** What signing in gives, which is all that is needed to connect again. */
export interface Credentials {
    userId: string;
    deviceId: string;
    accessToken: string;
    /** The only server the token may go to. */
    homeserver: string;
}

const DEVICE_NAME = "Beepette";
const PENDING = "Another verification is open. Cancel it on your other device, then try again here.";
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
        if (e.errcode === "M_LIMIT_EXCEEDED") {
            return new Error("Too many attempts. Wait a few minutes, then try again.");
        }
        return new Error(`Beeper answered with an error (${e.errcode ?? e.httpStatus ?? "unknown"}). Try again.`);
    }
    if (e instanceof sdk.ConnectionError) {
        return new Error("Can't reach Beeper. Check your connection, then try again.");
    }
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
    private stopped = false;
    private verifying = false;
    /** Whether the last look at the verification failed. */
    private unchecked = false;
    private readonly backupKey: BackupKey;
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
        );
        this.store = new EncryptedSyncStore(vault);
        this.store.onSaved = (ok) => {
            this.saves = ok;
            if (this.source.snapshot().status.kind === "live") this.upToDate();
        };
        this.client = sdk.createClient({
            baseUrl: homeserver,
            fetchFn: trimmed(guardedFetch(homeserver, this.guard)),
            store: this.store,
            localTimeoutMs: REQUEST_LIMIT,
            // Otherwise it keeps asking Beeper for the servers that calls go through.
            disableVoip: true,
            // The library would repeat a message by itself after a lost connection. The outbox decides that instead.
            scheduler: new sdk.MatrixScheduler(undefined, () => null),
            logger: silent,
            userId: who.userId,
            deviceId: who.deviceId,
            accessToken: who.accessToken,
            verificationMethods: [VerificationMethod.Sas],
            cryptoCallbacks: {
                getSecretStorageKey: ({ keys }) =>
                    Promise.resolve(this.key && keys[this.key.id] ? [this.key.id, this.key.bytes] : null),
            },
        });
        this.backupKey = new BackupKey(this.client, () => this.recheck());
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
        // Overlap the WASM download with reading the saved sync. Initialization below reports any failure.
        void sdk.preloadRustCrypto().catch(none);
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
                this.recheck();
            } else if (this.unchecked) this.recheck();
            if (state === sdk.SyncState.Syncing) this.upToDate();
            else if (state === sdk.SyncState.Prepared || state === sdk.SyncState.Catchup) {
                this.source.setStatus({ kind: "connecting", text: "Catching up", syncing: true });
            } else if (state === sdk.SyncState.Reconnecting || state === sdk.SyncState.Error) {
                this.source.setStatus({ kind: "offline", text: "Offline. Trying again" });
            }
        });
        this.client.on(CryptoEvent.KeysChanged, () => this.recheck());
        const token = await this.store.getSavedSyncToken();
        if (this.ended()) return;
        if (!token) this.source.setStatus({ kind: "connecting", text: "Getting your chats", syncing: true });
        await this.client.startClient(syncOptions(this.who.userId));
    }

    /** Shows that the chats are current, or that they can't be saved. */
    private upToDate(): void {
        const text = this.saves ? "Up to date" : CANT_SAVE;
        this.source.setStatus({ kind: "live", text });
    }

    /** Checks it while nothing waits for the answer. Without one the app can't send, so the next sync tries again. */
    private recheck(): void {
        this.unchecked = false;
        this.checkVerified().catch(() => (this.unchecked = true));
    }

    /** Checks whether the account has verified this browser, and allows sending only then. */
    private async checkVerified(): Promise<boolean> {
        if (this.ended()) return false;
        const crypto = this.client.getCrypto();
        const status = await crypto?.getDeviceVerificationStatus(this.who.userId, this.who.deviceId);
        const verified = status?.crossSigningVerified ?? false;
        if (this.source.snapshot().changes === "ended") return false;
        // Bridges may ignore messages from a browser the account hasn't verified, so sending waits for that.
        this.source.setChanges(verified ? "on" : "unverified");
        if (!verified) this.on.verification("needed");
        else if (!(await this.backupKey.isMissing())) this.on.verification("done");
        // While a verification runs, the key may still be on its way.
        else this.on.verification(this.verifying ? "checking" : "backup needed");
        return verified;
    }

    /** Runs only one verification at a time, so one method can't change the other's permissions. */
    private async verificationTask(run: () => Promise<void>): Promise<void> {
        this.guard.ended.signal.throwIfAborted();
        if (this.verifying) throw new Error("A verification is already in progress. Try again in a moment.");
        this.verifying = true;
        try {
            await run();
        } finally {
            this.verifying = false;
            await this.checkVerified().catch(none);
        }
    }

    /** Signs this browser with the account's existing identity, or only opens its backup if that is done. */
    async verify(text: string): Promise<void> {
        await this.verificationTask(() => this.verifyRecoveryKey(text));
    }

    /** Uses the recovery key of the existing secret storage. Never creates or replaces keys. */
    private async verifyRecoveryKey(text: string): Promise<void> {
        const c = this.client.getCrypto();
        if (!c) throw new Error("Encryption is still starting. Try again in a moment.");
        const verified = this.guard.changes;
        if (!verified) {
            const status = await c.getCrossSigningStatus();
            if (!status.publicKeysOnDevice || !status.privateKeysInSecretStorage) {
                throw new Error("This account has no identity that a recovery key can unlock. Nothing was changed.");
            }
        }
        const [id, info] = (await this.client.secretStorage.getKey()) ?? [];
        if (!id || !info) throw new Error("This account has no recovery key.");
        let bytes: Uint8Array<ArrayBuffer>;
        try {
            bytes = decodeRecoveryKey(text.replaceAll("-", " "));
        } catch {
            throw new Error("That isn't a complete recovery key. Check for missing or mistyped characters.");
        }
        try {
            if (!(await this.client.secretStorage.checkKey(bytes, info))) {
                throw new Error("That recovery key doesn't match this account.");
            }
            this.key = { id, bytes };
            this.guard.signature = !verified;
            if (!verified) await c.bootstrapCrossSigning({});
            // Without its key, the browser is still verified, and only older messages stay locked.
            try {
                await c.loadSessionBackupPrivateKeyFromSecretStorage();
            } catch {
                if (verified) throw new Error("The backup of older messages can't be opened with this recovery key.");
            }
        } catch (e) {
            throw explain(e);
        } finally {
            this.guard.signature = false;
            bytes.fill(0);
            this.key = undefined;
        }
        await this.refreshVerification();
    }

    /** Verifies this browser with another device of the account, once the person has compared the emojis on both. */
    async verifyWithEmoji(compare: CompareEmoji, closed: AbortSignal): Promise<void> {
        await this.verificationTask(async () => {
            const crypto = this.client.getCrypto();
            if (!crypto) throw new Error("Encryption is still starting. Try again in a moment.");
            const signal = AbortSignal.any([closed, this.guard.ended.signal]);
            signal.throwIfAborted();
            // The library can hand back a request that another device started. The person agreed to none of those here.
            if (crypto.getVerificationRequestsToDeviceInProgress(this.who.userId).some((req) => !req.initiatedByMe)) {
                throw new Error(PENDING);
            }
            this.guard.emojiUser = this.who.userId;
            this.guard.signature = true;
            let req: VerificationRequest | undefined;
            try {
                const started = await crypto.requestOwnUserVerification().catch(() => {
                    throw new Error("Can't ask your other devices. Check your connection, or use your recovery key.");
                });
                if (!started.initiatedByMe || !started.isSelfVerification) throw new Error(PENDING);
                req = started;
                const told = Promise.withResolvers<undefined>();
                this.guard.emojiDone = (id) => {
                    if (id === started.transactionId) told.resolve(undefined);
                };
                await compareWithPeer(req, compare, told.promise, signal);
            } finally {
                try {
                    if (req?.pending && !this.ended()) await req.cancel().catch(none);
                } finally {
                    delete this.guard.emojiUser;
                    delete this.guard.emojiDone;
                    this.guard.signature = false;
                }
            }
            await this.refreshVerification();
            await this.backupKey.wait(signal);
        });
    }

    /** Waits until the server shows the new signature, which is what allows sending. */
    private async refreshVerification(): Promise<void> {
        const crypto = this.client.getCrypto();
        for (let i = 0; i < 10; i++) {
            this.guard.ended.signal.throwIfAborted();
            // Of the library's calls, only this one asks the server again. Others wait until a sync mentions the change.
            await crypto?.userHasCrossSigningKeys().catch(none);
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
        await Promise.all([this.store.flush(), this.desk?.flush()]);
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
