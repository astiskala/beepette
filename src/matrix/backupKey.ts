import type { MatrixClient } from "matrix-js-sdk";
import { CryptoEvent } from "matrix-js-sdk/lib/crypto-api";

/** How long another device gets to pass on the key before the person is asked for it, in milliseconds. */
const WAIT = 10_000;

/** Follows whether this browser has the key to the account's backup, which holds the keys to older messages. */
export class BackupKey {
    private readonly here = new AbortController();

    /** Calls `arrived` whenever the library gets the key, from another device or with the recovery key. */
    constructor(
        private readonly client: MatrixClient,
        arrived: () => void,
    ) {
        client.on(CryptoEvent.KeyBackupDecryptionKeyCached, () => {
            this.here.abort();
            arrived();
        });
    }

    /** Whether the account has a backup that this browser can't open. False if that can't be found out. */
    async isMissing(): Promise<boolean> {
        const crypto = this.client.getCrypto();
        if (this.here.signal.aborted || !crypto) return false;
        const key = await crypto.getSessionBackupPrivateKey();
        if (key) {
            key.fill(0);
            this.here.abort();
            return false;
        }
        const backup = await crypto.getKeyBackupInfo().catch(() => null);
        // The key may have come in the meantime.
        return backup !== null && !this.here.signal.aborted;
    }

    /** Gives another device a moment to pass on the key, which the library asks it for once this browser is verified. */
    async wait(closed: AbortSignal): Promise<void> {
        if (!(await this.isMissing())) return;
        const over = AbortSignal.any([closed, this.here.signal, AbortSignal.timeout(WAIT)]);
        if (over.aborted) return;
        await new Promise((resolve) => over.addEventListener("abort", resolve, { once: true }));
    }
}
