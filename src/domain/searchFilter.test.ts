import { describe, expect, it } from "vitest";
import { entryOf } from "./findable.ts";
import type { Conversation, Directory } from "./inbox.ts";
import { chatsToSearch, narrowOf, startOf } from "./searchFilter.ts";
import type { Body, Message, Route } from "./types.ts";

const message = (body: Body, o: Partial<Message> = {}): Message => ({
    ...{ id: "1", chatId: "c", senderId: "a", senderName: "Ana", mine: false, at: 1, body },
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
        expect(narrow).toEqual({ from: +new Date(2026, 2, 1), before: +new Date(2026, 3, 1) });
        expect([startOf("2026-02-30"), startOf(""), startOf("20260-01-01")]).toEqual([undefined, undefined, undefined]);
    });
    it("is off without a choice", () => {
        expect([narrowOf({}), narrowOf({ sender: "  ", network: "w" })]).toEqual([undefined, undefined]);
        expect(narrowOf({ by: "others", sender: " Ana ", kinds: ["link"] })).toEqual({
            ...{ mine: false, sender: "Ana", kinds: ["link"] },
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
    it("picks only the chats of a merged one that are on the network or account", () => {
        expect(chatsToSearch({ network: "whatsapp" }, all, dir)).toEqual(["w1", "w2"]);
        expect(chatsToSearch({ account: "work" }, all, dir)).toEqual(["w1"]);
        expect(chatsToSearch({ network: "signal", who: "groups" }, all, dir)).toEqual([]);
    });
    it("leaves chats whose account isn't certain to a search without a network", () => {
        expect(chatsToSearch({ who: "groups" }, all, dir)).toEqual(["w2", "x"]);
        expect(chatsToSearch({ by: "me" }, all, dir)).toBeUndefined();
    });
});
