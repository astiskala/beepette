import { describe, expect, it } from "vitest";
import { entryOf } from "./findable.ts";
import type { Conversation, Directory } from "./inbox.ts";
import { readQuery, type Place } from "./query.ts";
import { SearchIndex } from "./search.ts";
import { chatsToSearch, narrowOf, startOf, type SearchFilter } from "./searchFilter.ts";
import type { Body, Message, Route } from "./types.ts";

const message = (body: Body, o: Partial<Message> = {}): Message => ({
    id: "1",
    chatId: "c",
    senderId: "a",
    senderName: "Ana",
    mine: false,
    at: 1,
    body,
    ...o,
});
const file = { name: "a.bin", mime: "x/y" };

describe("what search keeps of a message", () => {
    it("tells files apart, also those without words", () => {
        const kinds = (["image", "video", "voice", "file", "audio", "sticker"] as const).map(
            (kind) => entryOf(message({ kind, ...file }))?.kind,
        );
        expect(kinds).toEqual(["image", "video", "voice", "file", "file", undefined]);
        expect(entryOf(message({ kind: "image", ...file }))).toMatchObject({ text: "", kind: "image" });
    });
    it("notes links, also behind other words, and who sent it", () => {
        const rich = [{ tag: "a" as const, href: "https://a.example/", children: ["here"] }];
        expect(entryOf(message({ kind: "text", text: "here", rich }, { mine: true }))).toMatchObject({
            link: true,
            mine: true,
        });
        expect(entryOf(message({ kind: "text", text: "a.example" }))).not.toHaveProperty("link");
    });
    it("keeps nothing of what was deleted or can't be read", () => {
        expect(entryOf(message({ kind: "deleted" }))).toBeUndefined();
        expect(entryOf(message({ kind: "locked", reason: "" }))).toBeUndefined();
    });
});

describe("the filter as the person sets it", () => {
    it("covers whole days in their own time, the last one too", () => {
        const narrow = narrowOf({ from: "2026-03-01", to: "2026-03-31" });
        expect(narrow).toEqual({ from: new Date(2026, 2, 1).getTime(), before: new Date(2026, 3, 1).getTime() });
        expect([startOf("2026-02-30"), startOf(""), startOf("20260-01-01")]).toEqual([undefined, undefined, undefined]);
    });
    it("is off without a choice", () => {
        expect([narrowOf({}), narrowOf({ sender: "  ", from: "someday" })]).toEqual([undefined, undefined]);
        expect(narrowOf({ by: "others", sender: " Ana ", kinds: ["link"] })).toEqual({
            mine: false,
            sender: "Ana",
            kinds: ["link"],
        });
    });

    const on = (id: string, accountId?: string) => {
        const route: Route = accountId ? { state: "clear", accountId } : { state: "unknown" };
        return { id, route };
    };
    const convo = (group: boolean, ...chats: object[]) => ({ group, chats }) as unknown as Conversation;
    const all = [
        convo(false, on("w1", "work"), on("s1", "signal")),
        convo(true, on("w2", "home")),
        convo(true, on("x")),
    ];
    const dir = {
        networks: new Map(),
        accounts: new Map(
            [
                ["work", "whatsapp"],
                ["home", "whatsapp"],
                ["signal", "signal"],
            ].map(([id = "", networkId = ""]) => [id, { id, networkId, label: id }]),
        ),
    } satisfies Directory;
    const places: Place[] = [
        { part: "network", id: "whatsapp", names: ["WhatsApp"] },
        { part: "account", id: "work", names: ["WhatsApp, Work", "Work"] },
    ];
    it("picks only the chats of a merged one that are on the network or account", () => {
        expect(chatsToSearch({ network: "whatsapp" }, all, dir)).toEqual(["w1", "w2"]);
        expect(chatsToSearch({ account: "work" }, all, dir)).toEqual(["w1"]);
        expect(chatsToSearch({ network: "signal", who: "groups" }, all, dir)).toEqual([]);
    });
    /** What a search with only this filter and these words finds, by chat. */
    const found = (filter: SearchFilter, query = "", among = all) => {
        const index = new SearchIndex();
        for (const chatId of ["w1", "s1", "w2", "x"]) {
            const entry = { chatId, sender: "Ana", at: 1 };
            index.put({ ...entry, id: `${chatId}-van`, text: "the van" });
            index.put({ ...entry, id: `${chatId}-photo`, text: "", kind: "image" });
            index.put({ ...entry, id: `${chatId}-gone`, text: "a van that is gone", until: 50 });
            index.put({ ...entry, id: `${chatId}-deleted`, text: "a deleted van" });
            index.remove(chatId, `${chatId}-deleted`);
        }
        const [chatIds, narrow] = [chatsToSearch(filter, among, dir), narrowOf(filter)];
        const options = { now: 100, ...(chatIds && { chats: new Set(chatIds) }), ...(narrow && { narrow }) };
        return index.find(query, options).hits.map((h) => h.id);
    };
    it.each<[string, SearchFilter, string[]]>([
        ["groups", { who: "groups" }, ["w2", "x"]],
        ["direct chats, with every network of a merged one", { who: "direct" }, ["w1", "s1"]],
        ["a network, with only its part of a merged chat", { network: "whatsapp" }, ["w1", "w2"]],
        ["an account", { account: "work" }, ["w1"]],
        ["a network and groups", { network: "whatsapp", who: "groups" }, ["w2"]],
        ["filters that no chat fits", { network: "signal", who: "groups" }, []],
    ])("finds everything in the chats when only they are chosen: %s", (_, filter, chats) => {
        expect(found(filter)).toEqual(chats.flatMap((c) => [`${c}-van`, `${c}-photo`]));
        expect(found(filter, "van")).toEqual(chats.map((c) => `${c}-van`));
        expect(found({ ...filter, kinds: ["image"] })).toEqual(chats.map((c) => `${c}-photo`));
    });
    it("counts a choice that every chat fits, and nothing else, as a search without words", () => {
        const groups = all.filter((c) => c.group);
        expect(found({ who: "groups" }, "", groups)).toHaveLength(4);
        expect([found({}), found({}, " ", groups), found({ sender: " " })]).toEqual([[], [], []]);
    });
    it.each(["is:group", "is:dm", "network:whatsapp", "account:work", "network:whatsapp is:group"])(
        "finds the same for %s as for the choice it stands for",
        (typed) => {
            const read = readQuery(typed, places);
            const chosen: Record<string, SearchFilter> = {
                "is:group": { who: "groups" },
                "is:dm": { who: "direct" },
                "network:whatsapp": { network: "whatsapp" },
                "account:work": { account: "work" },
                "network:whatsapp is:group": { network: "whatsapp", who: "groups" },
            };
            expect(read).toEqual({ words: "", typed: chosen[typed] });
            expect(found(read.typed, read.words)).not.toEqual([]);
        },
    );
    it("leaves chats whose account isn't certain to a search without a network", () => {
        expect(chatsToSearch({ who: "groups" }, all, dir)).toEqual(["w2", "x"]);
        expect(chatsToSearch({ by: "me" }, all, dir)).toBeUndefined();
    });
});
