/**
 * @file The worker that holds the search index. Searching and saving a large index would otherwise hold up typing and
 * scrolling.
 */

import { Records } from "../storage/vault.ts";
import { MessageIndex } from "./messageIndex.ts";
import { serveDesk } from "./remoteDesk.ts";

// The page sends the key once, together with the line for everything else.
addEventListener(
    "message",
    ({ data, ports: [port] }: MessageEvent<CryptoKey>) => {
        if (port) serveDesk(port, async () => new MessageIndex(await Records.join(data)));
    },
    { once: true },
);
