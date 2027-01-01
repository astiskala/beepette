import { beforeEach, describe, expect, it, vi } from "vitest";
import * as sdk from "matrix-js-sdk";
import type { ISyncResponse } from "matrix-js-sdk";
import { EncryptedSyncStore, syncOptions, trimmed } from "./syncStore.ts";
import type { Vault } from "../storage/vault.ts";
import { FRIEND, ME, text } from "./testing.ts";

let records: Map<string, unknown>;
let writes: string[][];
let full: boolean;
const vault = {
    get: (name: string) => Promise.resolve(records.get(name)),
    put: (r: Record<string, unknown>) => {
        if (full) return Promise.reject(new Error("full"));
        writes.push(Object.keys(r));
        for (const [k, v] of Object.entries(r)) records.set(k, structuredClone(v));
        return Promise.resolve();
    },
} as unknown as Vault;

const joined = (next: string, rooms: Record<string, string>, more = {}) =>
    ({
        next_batch: next,
        rooms: {
            join: Object.fromEntries(
                Object.entries(rooms).map(([id, words]) => [
                    id,
                    {
                        timeline: { events: [text(FRIEND, words)], prev_batch: "p" },
                        state: { events: [] },
                        ephemeral: { events: [] },
                        account_data: { events: [] },
                        unread_notifications: {},
                    },
                ]),
            ),
            invite: {},
            leave: {},
            knock: {},
            ...more,
        },
    }) as unknown as ISyncResponse;
const reopened = async () => {
    const store = new EncryptedSyncStore(vault);
    await store.load();
    const saved = await store.getSavedSync();
    return { token: await store.getSavedSyncToken(), rooms: Object.keys(saved?.roomsData.join ?? {}).sort() };
};

beforeEach(() => {
    records = new Map();
    writes = [];
    full = false;
});

describe("the saved sync", () => {
    it("starts empty", async () => {
        const store = new EncryptedSyncStore(vault);
        await store.load();
        expect([await store.getSavedSync(), await store.getSavedSyncToken(), store.wantsSave()]).toEqual([
            null,
            null,
            false,
        ]);
        await store.flush();
        expect(writes).toEqual([]);
    });
    it("comes back with every chat, and later rewrites only the chats that changed", async () => {
        const store = new EncryptedSyncStore(vault);
        const many = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`!${i}:s`, "hi"]));
        await store.setSyncData(joined("one", many));
        expect(store.wantsSave()).toBe(true);
        await store.save();
        expect(await reopened()).toEqual({ token: "one", rooms: Object.keys(many).sort() });
        await store.setSyncData(joined("two", { "!5:s": "new" }));
        expect(store.wantsSave()).toBe(false);
        await store.flush();
        expect(writes[1]).toHaveLength(2);
        expect(await reopened()).toEqual({ token: "two", rooms: Object.keys(many).sort() });
    });
    it("saves the first sync at once, however few chats there are, and the next ones less often", async () => {
        const store = new EncryptedSyncStore(vault);
        await store.load();
        await store.setSyncData(joined("one", { "!1:s": "hi" }));
        expect(store.wantsSave()).toBe(true);
        await store.save();
        await store.setSyncData(joined("two", { "!1:s": "again" }));
        expect(store.wantsSave()).toBe(false);

        const later = new EncryptedSyncStore(vault);
        await later.load();
        await later.setSyncData(joined("three", { "!1:s": "more" }));
        expect(later.wantsSave()).toBe(false);
    });
    it("forgets a chat the person left", async () => {
        const store = new EncryptedSyncStore(vault);
        await store.setSyncData(joined("one", { "!a:s": "a", "!b:s": "b" }));
        await store.flush();
        const leave = { "!a:s": { timeline: { events: [] }, state: { events: [] }, account_data: { events: [] } } };
        await store.setSyncData(joined("two", {}, { leave }));
        await store.flush();
        expect((await reopened()).rooms).toEqual(["!b:s"]);
    });
    it("never pairs a new position with old chats after a failed save", async () => {
        const store = new EncryptedSyncStore(vault);
        await store.setSyncData(joined("one", { "!a:s": "a" }));
        await store.flush();
        full = true;
        await store.setSyncData(joined("two", { "!b:s": "b" }));
        await expect(store.flush()).rejects.toThrow("full");
        expect(await reopened()).toEqual({ token: "one", rooms: ["!a:s"] });
        full = false;
        await store.flush();
        expect(await reopened()).toEqual({ token: "two", rooms: ["!a:s", "!b:s"] });
    });
    it("asks for no state that isn't read, and drops what comes or was saved all the same", async () => {
        const asked = syncOptions(ME).filter?.getDefinition();
        expect(asked?.presence).toEqual({ not_types: ["*"] });
        expect(asked?.room?.state?.not_types).toEqual(["uk.half-shot.bridge"]);
        expect(asked?.room?.timeline?.unread_thread_notifications).toBe(true);

        /** A chat in which the bridge wrote its record under both names. */
        const both = () => {
            const events = ["m.bridge", "uk.half-shot.bridge"].map((type) => ({ type, state_key: "", content: {} }));
            return {
                timeline: { events: [] },
                state: { events },
                ephemeral: { events: [] },
                account_data: { events: [] },
            };
        };
        const types = async (of: EncryptedSyncStore, id: string) =>
            (await of.getSavedSync())?.roomsData.join[id]?.state?.events.map((e) => e.type);
        const load = trimmed(() =>
            Promise.resolve(Response.json({ next_batch: "one", rooms: { join: { "!a:s": both() } } })),
        );
        const data = (await (await load("https://matrix.example/_matrix/client/v3/sync")).json()) as ISyncResponse;
        expect(data.rooms.join["!a:s"]?.state?.events.map((e) => e.type)).toEqual(["m.bridge"]);
        const store = new EncryptedSyncStore(vault);
        await store.setSyncData(data);
        await store.flush();
        for (const name of records.keys()) if (name !== "sync") records.set(name, { "!old:s": both() });
        const later = new EncryptedSyncStore(vault);
        await later.load();
        expect(await types(later, "!old:s")).toEqual(["m.bridge"]);
    });
    it("keeps receiving when a save fails, says so, and catches up on it later", async () => {
        const store = new EncryptedSyncStore(vault);
        const told: boolean[] = [];
        store.onSaved = (ok) => told.push(ok);
        full = true;
        let syncs = 0;
        const many = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`!${i}:s`, "hi"]));
        const client = sdk.createClient({
            baseUrl: "https://matrix.example",
            userId: ME,
            accessToken: "invented",
            store,
            fetchFn: async (input) => {
                const path = new URL(input as string).pathname;
                if (!path.endsWith("/sync")) return Response.json(path.endsWith("/filter") ? { filter_id: "f" } : {});
                await new Promise((r) => setTimeout(r, 5));
                return Response.json(joined(`s${++syncs}`, syncs === 1 ? many : {}));
            },
        });
        await client.startClient();
        await vi.waitFor(() => expect(syncs).toBeGreaterThan(5), { timeout: 4000 });
        expect(told).toEqual([false]);
        await expect(store.flush()).rejects.toThrow("full");
        full = false;
        await store.flush();
        client.stopClient();
        expect(told.at(-1)).toBe(true);
        expect((await reopened()).rooms).toHaveLength(200);
    });
});
