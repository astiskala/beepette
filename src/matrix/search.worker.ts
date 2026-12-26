import { Records } from "../storage/vault.ts";
import { MessageIndex } from "./messageIndex.ts";
import { serveDesk } from "./remoteDesk.ts";

// Searching and saving a large index would otherwise hold up typing and scrolling.
addEventListener(
    "message",
    ({ data, ports: [port] }: MessageEvent<CryptoKey>) => {
        if (port) serveDesk(port, async () => new MessageIndex(await Records.join(data)));
    },
    { once: true },
);
