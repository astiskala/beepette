import type { Snapshot } from "../source/source.ts";

/** What can be wrong in the demo, by the word after `?demo=`. */
const STATES: Record<string, Pick<Snapshot, "changes" | "status">> = {
    connecting: { changes: "starting", status: { kind: "connecting", text: "Catching up", syncing: true } },
    offline: {
        changes: "on",
        status: { kind: "offline", text: "Offline. Trying again", last: Date.now() - 12 * 60_000 },
    },
    unverified: { changes: "unverified", status: { kind: "live", text: "Demo with invented chats" } },
    full: { changes: "on", status: { kind: "live", text: "This demo can't save", trouble: true } },
};

/** How the demo pretends to be doing. Without a word that it knows, all is well. */
export const pretend = (word = ""): Pick<Snapshot, "changes" | "status"> =>
    STATES[word] ?? { changes: "on", status: { kind: "live", text: "Demo with invented chats" } };
