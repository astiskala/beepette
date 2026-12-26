import { describe, expect, it } from "vitest";
import { directWith, personIn } from "./direct.ts";
import type { Chat, Participant } from "./types.ts";

const dana: Participant = { id: "dana", name: "Dana", role: "person" };
const none = {} as Chat["capabilities"];
const chat = (id: string, o: Partial<Chat> = {}): Chat => ({
    ...{ id, name: id, group: false, participants: [dana], capabilities: none, preview: "" },
    ...{ route: { state: "clear", accountId: "a" }, archived: false, lowPriority: false, muted: false },
    ...{ unread: 0, markedUnread: false, mentions: 0, lastActivity: 0 },
    ...o,
});
const group = chat("group", { group: true, participants: [dana, { id: "me", name: "You", role: "self" }] });

describe("the chat with one person of a group", () => {
    it("is the one on the same account, never a group they are both in", () => {
        const other = chat("other", { route: { state: "clear", accountId: "b" } });
        const unclear = chat("unclear", { route: { state: "unknown" } });
        expect(directWith([group, other, unclear], group, "dana")).toBeUndefined();
        expect(directWith([group, other, chat("direct")], group, "dana")?.id).toBe("direct");
        expect(directWith([chat("direct")], group, "eve")).toBeUndefined();
    });
    it("is offered only for other people, in a group whose network is clear", () => {
        expect(personIn(group, "dana")).toBe(dana);
        expect(personIn(group, "me")).toBeUndefined();
        expect(personIn(chat("direct"), "dana")).toBeUndefined();
        expect(personIn({ ...group, route: { state: "unknown" } }, "dana")).toBeUndefined();
        expect(personIn(undefined, "dana")).toBeUndefined();
    });
});
