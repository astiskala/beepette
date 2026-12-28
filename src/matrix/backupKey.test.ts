import type { MatrixClient } from "matrix-js-sdk";
import { expect, it, vi } from "vitest";
import { BackupKey } from "./backupKey.ts";

/** An account whose key and backup are what the test says. `arrive` passes on the key. */
function account({ key = null as Uint8Array | null, backup = () => Promise.resolve<object | null>({}) } = {}) {
    let arrive = (): void => undefined;
    const crypto = { getSessionBackupPrivateKey: () => Promise.resolve(key), getKeyBackupInfo: vi.fn(backup) };
    const client = { on: (_: string, l: () => void) => (arrive = l), getCrypto: () => crypto };
    const arrived = vi.fn();
    return {
        key: new BackupKey(client as unknown as MatrixClient, arrived),
        arrived,
        arrive: () => arrive(),
        asked: crypto.getKeyBackupInfo,
    };
}

it("misses a key only if the account has a backup", async () => {
    expect(await account().key.isMissing()).toBe(true);
    expect(await account({ backup: () => Promise.resolve(null) }).key.isMissing()).toBe(false);
    expect(await account({ backup: () => Promise.reject(new Error("offline")) }).key.isMissing()).toBe(false);
});

it("finds the key it already has, wipes the copy and doesn't ask the server", async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const { key, asked } = account({ key: bytes });
    expect(await key.isMissing()).toBe(false);
    expect([...bytes]).toEqual([0, 0, 0]);
    expect(asked).not.toHaveBeenCalled();
});

it("notices a key that arrives while it asks", async () => {
    const found = Promise.withResolvers<object>();
    const { key, asked, arrive, arrived } = account({ backup: () => found.promise });
    const missing = key.isMissing();
    await vi.waitFor(() => expect(asked).toHaveBeenCalled());
    arrive();
    found.resolve({});
    expect(await missing).toBe(false);
    expect(arrived).toHaveBeenCalledOnce();
});

it("waits for the key, but not past closing or ten seconds", async () => {
    const other = account();
    const waiting = other.key.wait(new AbortController().signal);
    await vi.waitFor(() => expect(other.asked).toHaveBeenCalled());
    other.arrive();
    await waiting;

    const dialog = new AbortController();
    const closing = account().key.wait(dialog.signal);
    dialog.abort();
    await closing;

    const limit = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(limit.signal);
    const late = account().key.wait(new AbortController().signal);
    await vi.waitFor(() => expect(timeout).toHaveBeenCalledWith(10_000));
    limit.abort();
    await late;
    timeout.mockRestore();
});
