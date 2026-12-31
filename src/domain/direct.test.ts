import { describe, expect, it } from "vitest";
import { canStart, directWith, newContacts, personIn } from "./direct.ts";
import { BEEPER, type Chat, type Participant } from "./types.ts";

const dana: Participant = { id: "dana", name: "Dana", role: "person" };
const none = {} as Chat["capabilities"];
const chat = (id: string, o: Partial<Chat> = {}): Chat => ({
    id,
    name: id,
    group: false,
    participants: [dana],
    capabilities: none,
    preview: "",
    route: { state: "clear", accountId: "a" },
    archived: false,
    lowPriority: false,
    muted: false,
    unread: 0,
    markedUnread: false,
    mentions: 0,
    lastActivity: 0,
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

describe("people on Beeper itself", () => {
    const route = { state: "clear", accountId: BEEPER } as const;
    const club = chat("club", { group: true, route });
    it("aren't offered a new chat, which no bridge would set up, but one there is already opens", () => {
        expect([canStart(group), canStart(club), canStart(chat("x", { route: { state: "unknown" } }))]).toEqual([
            true,
            false,
            false,
        ]);
        expect(newContacts([club])).toEqual([]);
        expect(directWith([club, chat("direct", { route })], club, "dana")?.id).toBe("direct");
    });
});

describe("new chat", () => {
    it("keeps one group per person and account, excluding existing direct chats even if hidden", () => {
        const other = chat("other", { group: true, route: { state: "clear", accountId: "b" } });
        const chats = [group, chat("second", { group: true }), other];
        expect(newContacts(chats).map((c) => c.from.id)).toEqual(["group", "other"]);
        expect(newContacts([...chats, chat("direct", { aside: "hidden" })])).toEqual([{ from: other, person: dana }]);
    });
    it("leaves out people without a name, and puts bare numbers last", () => {
        const person = (id: string, name: string): Participant => ({ id, name, role: "person" });
        const participants = [
            person("1", "+15550100"),
            person("@x:y", "@x:y"),
            person("3", "Émile"),
            person("4", "Zoe"),
        ];
        const names = newContacts([chat("mixed", { group: true, participants })]).map((c) => c.person.name);
        expect(names).toEqual(["Émile", "Zoe", "+15550100"]);
    });
    it("skips requests, hidden groups and groups without a clear account", () => {
        expect(
            newContacts([
                { ...group, aside: "request" },
                { ...group, aside: "hidden" },
                { ...group, route: { state: "unknown" } },
            ]),
        ).toEqual([]);
    });
});
