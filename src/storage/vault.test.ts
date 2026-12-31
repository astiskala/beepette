import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eraseAll, Vault } from "./vault.ts";

let vault: Vault;
beforeEach(async () => (vault = await Vault.open()));
afterEach(async () => {
    vault.close();
    await eraseAll();
});

/** Everything on disk, as someone reading the browser's profile would find it. */
async function onDisk(): Promise<Map<string, { iv: Uint8Array; data: ArrayBuffer }>> {
    const db = await new Promise<IDBDatabase>((resolve) => {
        const r = indexedDB.open("beepette");
        r.onsuccess = () => resolve(r.result);
    });
    const store = db.transaction("records", "readwrite").objectStore("records");
    const all = await new Promise<Map<string, never>>((resolve) => {
        const out = new Map<string, never>();
        const r = store.openCursor();
        r.onsuccess = () => {
            const at = r.result;
            if (!at) {
                resolve(out);
                return;
            }
            out.set(at.key as string, at.value as never);
            at.continue();
        };
    });
    db.close();
    return all;
}

describe("the vault", () => {
    it("gives back what it was given, also after it is opened again", async () => {
        await vault.put({ a: { words: "secret words" }, b: [1] });
        vault.close();
        vault = await Vault.open();
        expect([await vault.get("a"), await vault.get("b"), await vault.get("c")]).toEqual([
            { words: "secret words" },
            [1],
            undefined,
        ]);
    });
    it("writes nothing readable", async () => {
        await vault.put({ a: "secret words" });
        await vault.putFile("file:1", new Blob(["secret words"]));
        for (const { data } of (await onDisk()).values()) {
            expect(new TextDecoder("latin1").decode(data)).not.toContain("secret");
        }
    });
    it("refuses a record that was swapped for another", async () => {
        await vault.put({ a: 1, b: 2 });
        const { a } = Object.fromEntries(await onDisk());
        const db = await new Promise<IDBDatabase>((resolve) => {
            const r = indexedDB.open("beepette");
            r.onsuccess = () => resolve(r.result);
        });
        const tx = db.transaction("records", "readwrite");
        tx.objectStore("records").put(a, "b");
        await new Promise((r) => (tx.oncomplete = r));
        db.close();
        await expect(vault.get("b")).rejects.toThrow();
    });
    it("keeps files, deletes records, and sweeps only what nothing needs", async () => {
        await vault.putFile("file:1", new Blob(["one"]));
        await vault.putFile("file:2", new Blob(["two"]));
        await vault.put({ other: 1, gone: 1 });
        await vault.put({ gone: undefined });
        await vault.sweep("file:", new Set(["file:2"]));
        const read = async (n: string) => {
            const data = await vault.getFile(n);
            return data && new TextDecoder().decode(data);
        };
        expect([await read("file:1"), await read("file:2")]).toEqual([undefined, "two"]);
        expect([await vault.get("other"), await vault.get("gone")]).toEqual([1, undefined]);
    });
    it("has one steady key for the encryption library, and a new one after everything is erased", async () => {
        const first = await vault.cryptoStoreKey();
        expect(first).toHaveLength(32);
        expect(await vault.cryptoStoreKey()).toEqual(first);
        vault.close();
        await eraseAll();
        expect(await indexedDB.databases()).toEqual([]);
        vault = await Vault.open();
        expect(await vault.cryptoStoreKey()).not.toEqual(first);
    });
});

describe("the passphrase lock", () => {
    const right = "four invented plain words";
    it("opens only with the passphrase, and keeps what was saved before", async () => {
        await vault.put({ a: "kept" });
        const key = await vault.cryptoStoreKey();
        await vault.setPassphrase(right);
        vault.close();
        expect(await Vault.isLocked()).toBe(true);
        await expect(Vault.open()).rejects.toThrow("locked");
        await expect(Vault.open("wrong")).rejects.toThrow("That passphrase isn't right.");
        vault = await Vault.open(right);
        expect([await vault.get("a"), await vault.cryptoStoreKey()]).toEqual(["kept", key]);
    });
    it("leaves no key on disk that opens the data", async () => {
        await vault.put({ a: "kept" });
        await vault.setPassphrase(right);
        const key = (await onDisk()).get("key") as unknown as Record<string, unknown>;
        expect(Object.values(key).filter((v) => v instanceof CryptoKey)).toEqual([]);
        expect(Object.keys(key).sort()).toEqual(["data", "iv", "rounds", "salt"]);
    });
    it("changes or comes off only with the current passphrase", async () => {
        await vault.setPassphrase(right);
        await expect(vault.setPassphrase(undefined, "wrong")).rejects.toThrow("isn't right");
        await expect(vault.setPassphrase("another long one")).rejects.toThrow("isn't right");
        expect(vault.locks).toBe(true);
        await vault.setPassphrase("another long one", right);
        await vault.setPassphrase(undefined, "another long one");
        expect([vault.locks, await Vault.isLocked()]).toEqual([false, false]);
    });
    it("treats the same words typed on another keyboard alike", async () => {
        await vault.setPassphrase("caf\u00e9 au lait");
        vault.close();
        vault = await Vault.open("cafe\u0301 au lait");
        expect(vault.locks).toBe(true);
    });
    it("turns down a short passphrase", async () => {
        await expect(vault.setPassphrase("short")).rejects.toThrow("at least 8");
        expect(await Vault.isLocked()).toBe(false);
    });
});

describe("when the browser drops the connection to its storage", () => {
    let last: IDBDatabase;
    const realOpen = indexedDB.open.bind(indexedDB);
    beforeEach(async () => {
        vi.spyOn(indexedDB, "open").mockImplementation((...a) => {
            const r = realOpen(...a);
            r.addEventListener("success", () => (last = r.result));
            return r;
        });
        vault.close();
        vault = await Vault.open();
    });
    afterEach(() => vi.restoreAllMocks());
    /** Safari closes it from outside and tells the page. */
    const drop = () => {
        last.close();
        last.onclose?.(new Event("close"));
    };

    it("opens it again, and says so once", async () => {
        const lost = vi.fn();
        vault.onLost = lost;
        await vault.put({ a: 1 });
        drop();
        await Promise.all([vault.put({ b: 2 }), vault.putFile("file:1", new Blob(["x"])), vault.get("a")]);
        expect([await vault.get("a"), await vault.get("b")]).toEqual([1, 2]);
        expect((await vault.getFile("file:1"))?.byteLength).toBe(1);
        await vault.sweep("file:", new Set());
        await vault.setPassphrase("a long passphrase");
        expect(lost).toHaveBeenCalledTimes(1);
        drop();
        await vault.setPassphrase(undefined, "a long passphrase");
        expect(vault.locks).toBe(false);
    });
    it("stays closed after it was closed, or erased from elsewhere", async () => {
        vault.close();
        await expect(vault.put({ a: 1 })).rejects.toThrow();
        vault = await Vault.open();
        await eraseAll();
        await expect(vault.put({ a: 1 })).rejects.toThrow();
        expect((await indexedDB.databases()).length).toBe(0);
    });
    it("writes nothing into a new, empty database", async () => {
        const other = last;
        other.onversionchange = null;
        other.close();
        await eraseAll();
        await expect(vault.put({ a: 1 })).rejects.toThrow("gone");
    });
});
