import { EventTimeline } from "matrix-js-sdk";
import { describe, expect, it, vi } from "vitest";
import type { Chat } from "../domain/types.ts";
import type { SearchDesk } from "./messageIndex.ts";
import { Searching } from "./searching.ts";
import { CHAT, FRIEND, people, testClient, testRoom, text } from "./testing.ts";

const DAY = 86_400_000;
const chat = (id: string, days: number, more: Partial<Chat> = {}) =>
    ({ id, lastActivity: Date.now() - days * DAY, ...more }) as Chat;
const hit = (chatId: string) => ({ chatId, id: "$1", at: 1, sender: "Dana", by: FRIEND, text: "the van" });
const newDesk = (o: Partial<SearchDesk> = {}): SearchDesk => ({
    open: () => Promise.resolve({}),
    change: vi.fn(),
    find: () => Promise.resolve({ hits: [], more: false, count: 0 }),
    flush: () => Promise.resolve(),
    close: () => Promise.resolve(),
    ...o,
});

/** Search over these chats, with the chats whose older messages it asks the server for. */
async function searching(chats: Chat[], { desk = newDesk(), keys = true } = {}) {
    const client = testClient();
    for (const { id } of chats) {
        const room = await testRoom(client, [...people(), text(FRIEND, "hello")], id);
        room.getLiveTimeline().setPaginationToken("older", EventTimeline.BACKWARDS);
    }
    const asked: string[] = [];
    vi.spyOn(client, "createMessagesRequest").mockImplementation((id) => {
        asked.push(id);
        return Promise.resolve({ start: "older", chunk: [] });
    });
    const search = new Searching(desk, { chats: () => chats, hasKeys: () => keys });
    return { search, client, asked, read: () => chats.forEach((c) => search.read(c.id)) };
}

describe("search", () => {
    it("says that it isn't ready before there is a client, or where workers are missing", async () => {
        const { search, client } = await searching([]);
        await expect(search.find("van")).rejects.toThrow("Search isn't available yet");
        await expect(search.further()).rejects.toThrow("Search isn't available yet");
        const without = new Searching(undefined, { chats: () => [], hasKeys: () => true });
        without.attach(client);
        await expect(without.find("van")).rejects.toThrow("Search isn't available yet");
    });
    it("leaves out messages of chats that aren't in the list", async () => {
        const desk = newDesk({
            find: () => Promise.resolve({ hits: [hit(CHAT), hit("!left:s")], more: false, count: 2 }),
        });
        const { search, client } = await searching([chat(CHAT, 1)], { desk });
        search.attach(client);
        expect((await search.find("van")).hits).toEqual([hit(CHAT)]);
    });
    it("reads further back by itself only in recent chats that aren't set aside, the newest first", async () => {
        const chats = [chat("!b:s", 2), chat("!old:s", 91), chat("!aside:s", 1, { aside: "hidden" }), chat("!a:s", 1)];
        const { search, client, asked, read } = await searching(chats);
        search.attach(client);
        read();
        await vi.waitFor(() => expect(asked).toEqual(["!a:s", "!b:s"]));
    });
    it("reads further back in the latest of many chats only", async () => {
        const chats = Array.from({ length: 101 }, (_, i) => chat(`!${i}:s`, 101 - i));
        const { search, client, asked } = await searching(chats, { keys: false });
        search.attach(client);
        await search.further(chats.map((c) => c.id));
        expect([asked.length, asked[0], asked.includes("!0:s")]).toEqual([100, "!100:s", false]);
    });
    it("waits for the keys before it reads anything by itself", async () => {
        const { search, client, asked, read } = await searching([chat(CHAT, 1)], { keys: false });
        search.attach(client);
        read();
        await new Promise((r) => setTimeout(r, 120));
        expect(asked).toEqual([]);
        // What the person asks for is another matter.
        expect(await search.further([CHAT])).toBe(false);
        expect(asked).toEqual([CHAT]);
    });
});
