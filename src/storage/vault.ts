/**
 * @file Encrypted storage in this browser. One random data key protects everything, and that key is itself wrapped,
 * with a key kept beside it or with one made from the person's passphrase.
 */

import { deleteDB, openDB, unwrap as native, type IDBPDatabase } from "idb";

/** The name of the database. The encryption library's own starts with it too. */
const DB = "beepette";
/** The one object store, which holds every record by name. */
const STORE = "records";
/** The name of the wrapped data key among the records. */
const KEY = "key";

/** Encrypted bytes, with the random start value they need to be opened again. */
interface Sealed {
    iv: Uint8Array<ArrayBuffer>;
    data: ArrayBuffer;
}

/** Connections that were closed on purpose, so they stay closed. */
const ended = new WeakSet<IDBPDatabase>();
/** Closes the database for good, so that it isn't opened again when the browser reports it closed. */
function close(db: IDBPDatabase): void {
    ended.add(db);
    db.close();
}
/** Whether the database still takes requests. A browser can close it at any time. */
function isOpen(db: IDBPDatabase): boolean {
    try {
        // The library would report the end of this transaction as an error.
        native(db).transaction(STORE).abort();
        return true;
    } catch {
        return false;
    }
}

/** Reads and writes sealed records. A worker can hold this with the data key alone, which it can use but not read. */
export class Records {
    /** Called when the browser closed the storage by itself. Other databases of this page are closed then too. */
    onLost: (() => void) | undefined;
    private reopening: Promise<void> | undefined;

    protected constructor(
        private db: IDBPDatabase,
        private readonly aes: CryptoKey,
    ) {
        this.watch();
    }

    /** Opens the database again as soon as the browser closes it. */
    private watch(): void {
        const { db } = this;
        db.onclose = () => void this.reopen(db).catch(() => undefined);
    }

    /** Safari drops the connection of a page that waits in the background, and every later use of it fails. */
    protected async use<T>(work: (db: IDBPDatabase) => Promise<T>): Promise<T> {
        const { db } = this;
        try {
            return await work(db);
        } catch (e) {
            if (ended.has(db) || isOpen(db)) throw e;
            await this.reopen(db);
            return work(this.db);
        }
    }

    /** Replaces a database that was lost. Everyone who asks meanwhile waits for the same new one. */
    private async reopen(lost: IDBPDatabase): Promise<void> {
        if (this.db !== lost || ended.has(lost)) return;
        this.reopening ??= this.replace().finally(() => (this.reopening = undefined));
        await this.reopening;
    }

    /** Opens the database again, and accepts it only if it still holds its key. */
    private async replace(): Promise<void> {
        const before = this.db;
        const db = await openDb();
        // Without its key this is a new, empty database, and nothing written there could be read again.
        const known = await savedKey(db);
        if (!known || ended.has(before)) {
            close(db);
            throw new Error("The saved data is gone. Reload the page.");
        }
        this.db = db;
        this.watch();
        this.onLost?.();
    }

    /** Joins an open vault from a worker. */
    static async join(key: CryptoKey): Promise<Records> {
        return new Records(await openDb(), key);
    }

    /** The key that the records are encrypted with. */
    get key(): CryptoKey {
        return this.aes;
    }

    /** Reads and decrypts a record. Undefined if there is none. */
    async get<T>(name: string): Promise<T | undefined> {
        const sealed = await this.use((db) => db.get(STORE, name) as Promise<Sealed | undefined>);
        return sealed && this.unseal<T>(name, sealed);
    }

    /** Writes all records or none. An undefined value deletes its record. */
    async put(records: Record<string, unknown>): Promise<void> {
        const sealed = await Promise.all(
            Object.entries(records).map(
                async ([name, v]) => [name, v === undefined ? undefined : await this.seal(name, v)] as const,
            ),
        );
        await this.use(async (db) => {
            const { store, done } = db.transaction(STORE, "readwrite");
            await Promise.all([...sealed.map(([name, s]) => (s ? store.put(s, name) : store.delete(name))), done]);
        });
    }

    /** How many bytes these records take together, without what the browser adds to them. */
    async size(names: string[]): Promise<number> {
        const sealed = await this.use((db) =>
            Promise.all(names.map((name) => db.get(STORE, name) as Promise<Sealed | undefined>)),
        );
        return sealed.reduce((n, s) => n + (s?.data.byteLength ?? 0), 0);
    }

    /** Files are sealed as they are, without the detour through JSON. */
    async putFile(name: string, file: Blob): Promise<void> {
        const sealed = await this.sealBytes(name, await file.arrayBuffer());
        await this.use((db) => db.put(STORE, sealed, name));
    }

    /** Reads and decrypts a file. Undefined if there is none. */
    async getFile(name: string): Promise<ArrayBuffer | undefined> {
        const sealed = await this.use((db) => db.get(STORE, name) as Promise<Sealed | undefined>);
        return sealed && this.unsealBytes(name, sealed);
    }

    /** Deletes every record under this prefix except the ones to keep. */
    async sweep(prefix: string, keep: Set<string>): Promise<void> {
        await this.use(async (db) => {
            const { store, done } = db.transaction(STORE, "readwrite");
            const old = (k: IDBValidKey) => typeof k === "string" && k.startsWith(prefix) && !keep.has(k);
            const keys = await store.getAllKeys();
            await Promise.all([...keys.filter(old).map((k) => store.delete(k)), done]);
        });
    }

    /** Deletes every record but these and the key that opens them. */
    keepOnly(names: string[]): Promise<void> {
        return this.sweep("", new Set([KEY, ...names]));
    }

    /** Closes the storage. It can't be used afterwards. */
    close(): void {
        close(this.db);
    }

    /** Encrypts bytes. The record's name is authenticated, so records can't be swapped for one another. */
    private async sealBytes(name: string, plain: BufferSource): Promise<Sealed> {
        const iv = crypto.getRandomValues(new Uint8Array(12));
        return {
            iv,
            data: await crypto.subtle.encrypt(
                { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(name) },
                this.aes,
                plain,
            ),
        };
    }

    /** Decrypts bytes. Fails if they were changed, or saved under another name. */
    private unsealBytes(name: string, s: Sealed): Promise<ArrayBuffer> {
        return crypto.subtle.decrypt(
            { name: "AES-GCM", iv: s.iv, additionalData: new TextEncoder().encode(name) },
            this.aes,
            s.data,
        );
    }

    /** Encrypts a value as JSON. */
    private seal(name: string, value: unknown): Promise<Sealed> {
        return this.sealBytes(name, new TextEncoder().encode(JSON.stringify(value)));
    }

    /** Decrypts a value that was saved as JSON. */
    private async unseal<T>(name: string, s: Sealed): Promise<T> {
        return JSON.parse(new TextDecoder().decode(await this.unsealBytes(name, s))) as T;
    }
}

/** What is stored under the key's name. Without a lock the wrapping key lies beside it. */
type SavedKey = Sealed & ({ wrap: CryptoKey } | { salt: Uint8Array<ArrayBuffer>; rounds: number });

/** What OWASP's password storage cheat sheet asks for with this hash. */
const ROUNDS = 600_000;
/** The fewest characters a passphrase may have. */
const SHORTEST = 8;
const WRONG = "That passphrase isn't right.";

/** The app's encrypted storage, with the key that opens it and the passphrase that can protect that key. */
export class Vault extends Records {
    private constructor(
        db: IDBPDatabase,
        aes: CryptoKey,
        private readonly raw: Uint8Array<ArrayBuffer>,
        private locked: boolean,
    ) {
        super(db, aes);
    }

    /** Opens the storage, and makes its key the first time. Needs the passphrase if one was set. */
    static async open(passphrase?: string): Promise<Vault> {
        const db = await openDb();
        try {
            const saved = await savedKey(db);
            if (saved) {
                const raw = await unwrap(saved, passphrase);
                return new Vault(db, await derive(raw, "records"), raw, "salt" in saved);
            }
            const raw = crypto.getRandomValues(new Uint8Array(32));
            await saveKey(db, await wrapFreely(raw));
            return new Vault(db, await derive(raw, "records"), raw, false);
        } catch (e) {
            close(db);
            throw e;
        }
    }

    /** Whether a passphrase is needed to open the storage. */
    static async isLocked(): Promise<boolean> {
        const db = await openDb();
        const saved = await savedKey(db).finally(() => close(db));
        return !!saved && "salt" in saved;
    }

    /** Whether opening it takes a passphrase. */
    get locks(): boolean {
        return this.locked;
    }

    /** Sets, changes or takes off the passphrase. The data key stays the same, so no data is rewritten. */
    async setPassphrase(next: string | undefined, current?: string): Promise<void> {
        const saved = await this.use(savedKey);
        if (saved && "salt" in saved) await unwrap(saved, current ?? "");
        if (next !== undefined && next.length < SHORTEST) {
            throw new Error(`Use a passphrase of at least ${SHORTEST} characters.`);
        }
        const key = next === undefined ? await wrapFreely(this.raw) : await wrapWith(this.raw, next);
        await this.use((db) => saveKey(db, key));
        this.locked = next !== undefined;
    }

    /** A separate key for the encryption library's own database. */
    async cryptoStoreKey(): Promise<Uint8Array<ArrayBuffer>> {
        return new Uint8Array(await crypto.subtle.deriveBits(params("crypto store"), await hkdf(this.raw), 256));
    }
}

/** Opens the database, and lets go of it when another tab wants to delete it. */
async function openDb(): Promise<IDBPDatabase> {
    const db = await openDB(DB, 1, { upgrade: (made) => void made.createObjectStore(STORE) });
    // Without this, deleting the database from another tab would wait forever.
    db.onversionchange = () => close(db);
    return db;
}

/** Reads the saved key, which is itself encrypted. */
const savedKey = (db: IDBPDatabase) => db.get(STORE, KEY) as Promise<SavedKey | undefined>;

/** Saves the encrypted key, in place of the one before. */
async function saveKey(db: IDBPDatabase, key: SavedKey): Promise<void> {
    await db.put(STORE, key, KEY);
}

/** Encrypts the main key with another key. */
async function sealKey(raw: Uint8Array<ArrayBuffer>, wrap: CryptoKey): Promise<Sealed> {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    return { iv, data: await crypto.subtle.encrypt({ name: "AES-GCM", iv }, wrap, raw) };
}

/** Encrypts the main key with one that the browser keeps but never shows, for storage without a passphrase. */
async function wrapFreely(raw: Uint8Array<ArrayBuffer>): Promise<SavedKey> {
    const wrap = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    return { ...(await sealKey(raw, wrap)), wrap };
}

/** Encrypts the main key with a passphrase, so nothing on disk can open it. */
async function wrapWith(raw: Uint8Array<ArrayBuffer>, passphrase: string): Promise<SavedKey> {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    return { ...(await sealKey(raw, await stretch(passphrase, salt, ROUNDS))), salt, rounds: ROUNDS };
}

/** Recovers the main key. Fails if the passphrase is missing or wrong. */
async function unwrap(saved: SavedKey, passphrase: string | undefined): Promise<Uint8Array<ArrayBuffer>> {
    if ("salt" in saved && passphrase === undefined) throw new Error("The saved data is locked.");
    const wrap = "salt" in saved ? await stretch(passphrase ?? "", saved.salt, saved.rounds) : saved.wrap;
    try {
        return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: saved.iv }, wrap, saved.data));
    } catch {
        throw new Error("salt" in saved ? WRONG : "The saved data can't be opened.");
    }
}

/** Makes guessing slow. The same letters can be typed in two forms, so they are brought to one first. */
async function stretch(passphrase: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
    const typed = new TextEncoder().encode(passphrase.normalize("NFKC"));
    const base = await crypto.subtle.importKey("raw", typed, "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey(
        { name: "PBKDF2", hash: "SHA-256", salt, iterations },
        base,
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt", "decrypt"],
    );
}

/** The settings to derive a key for one purpose, so that no two purposes share a key. */
const params = (info: string): HkdfParams => ({
    name: "HKDF",
    hash: "SHA-256",
    salt: new Uint8Array(32),
    info: new TextEncoder().encode(`beepette ${info}`),
});
/** Prepares the main key for deriving others from it. */
const hkdf = (raw: Uint8Array<ArrayBuffer>) =>
    crypto.subtle.importKey("raw", raw, "HKDF", false, ["deriveBits", "deriveKey"]);
/** Derives the encryption key for one purpose. */
const derive = async (raw: Uint8Array<ArrayBuffer>, info: string) =>
    crypto.subtle.deriveKey(params(info), await hkdf(raw), { name: "AES-GCM", length: 256 }, false, [
        "encrypt",
        "decrypt",
    ]);

/** Deletes every database Beepette made. Close open connections first. */
export async function eraseAll(): Promise<void> {
    const names = (await indexedDB.databases())
        .map((d) => d.name ?? "")
        .filter((n) => n === DB || n.startsWith(`${DB}-`) || n.startsWith(`${DB}:`));
    const blocked: string[] = [];
    await Promise.all(
        names.map(
            (n) =>
                new Promise<void>((resolve) => {
                    // One that is still in use would be waited for as long as that lasts.
                    const inUse = () => {
                        blocked.push(n);
                        resolve();
                    };
                    deleteDB(n, { blocked: inUse }).then(resolve, inUse);
                }),
        ),
    );
    if (blocked.length) throw new Error("Some saved data is still in use. Close other Beepette tabs and try again.");
}
