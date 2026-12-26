import { describe, expect, it } from "vitest";
import { cameBack, isDue, placesNow, type ArchiveRules } from "./autoArchive.ts";
import { buildConversations, type Conversation, type Marks } from "./inbox.ts";
import type { Chat, MergedChat } from "./types.ts";

const NOW = 1_000_000;
const chat = (o: Partial<Chat> = {}): Chat => ({
    ...{ id: "a", name: "Dana", group: false, route: { state: "clear", accountId: "w" }, participants: [] },
    ...{ capabilities: {}, archived: false, lowPriority: false, muted: false },
    ...{ unread: 0, markedUnread: false, mentions: 0, preview: "" },
    ...{ lastActivity: NOW - 100, lastMessage: { at: NOW - 100, mine: false } },
    ...o,
});
const dir = { networks: new Map(), accounts: new Map() };
const build = (chats: Chat[], merged: MergedChat[] = [], marks?: Marks): Conversation =>
    buildConversations(chats, merged, dir, marks)[0]!;
const mine = (at: number): Partial<Chat> => ({ lastActivity: at, lastMessage: { at, mine: true } });
const both = [{ id: "m", name: "Dana", chatIds: ["a", "b"] }];

const QUIET: ArchiveRules = { answered: 0, quiet: 100 };
const ANSWERED: ArchiveRules = { answered: 100, quiet: 0 };
const due = (o: Partial<Chat>, rules = QUIET, returned?: number) => isDue(build([chat(o)]), rules, NOW, returned);

describe("archiving quiet chats", () => {
    it("waits exactly as long as asked", () => {
        expect(due({})).toBe(true);
        expect(due({ lastActivity: NOW - 99, lastMessage: { at: NOW - 99, mine: false } })).toBe(false);
    });
    it("counts a reaction as something new", () => expect(due({ lastActivity: NOW - 1 })).toBe(false));
    it("doesn't take a date in the future for an old one", () => expect(due(mine(NOW + 500))).toBe(false));
    it("archives muted chats and groups too", () => expect(due({ muted: true, group: true })).toBe(true));
});

describe("archiving answered chats", () => {
    it("needs the person to have the last word", () => {
        expect(due(mine(NOW - 100), ANSWERED)).toBe(true);
        expect(due({}, ANSWERED)).toBe(false);
    });
    it("waits exactly as long as asked", () => expect(due(mine(NOW - 99), ANSWERED)).toBe(false));
    it("goes by the newest message of a merged chat, whichever network it is on", () => {
        const answered = chat({ id: "a", ...mine(NOW - 200) });
        const later = (last: Partial<Chat>) => build([answered, chat({ id: "b", ...last })], both);
        expect(isDue(later({}), ANSWERED, NOW)).toBe(false);
        expect(isDue(later(mine(NOW - 150)), ANSWERED, NOW)).toBe(true);
    });
});

describe("what no rule touches", () => {
    const always: ArchiveRules = { answered: 1, quiet: 1 };
    it("does nothing unless a rule is on", () => {
        for (const never of [0, -1, NaN]) expect(due(mine(1), { answered: never, quiet: never })).toBe(false);
    });
    it.each<[string, Partial<Chat>]>([
        ["unread", { unread: 1 }],
        ["marked as unread", { markedUnread: true }],
        ["one with a mention", { mentions: 1 }],
        ["pinned", { pinOrder: 1 }],
        ["low priority", { lowPriority: true }],
        ["snoozed", { snoozedUntil: NOW + 5 }],
        ["a message request", { aside: "request" }],
        ["hidden", { aside: "hidden" }],
        ["archived already", { archived: true }],
        ["one without messages", { lastMessage: "none" }],
    ])("%s", (_, o) => expect(due({ ...mine(1), ...o }, always)).toBe(false));
    it("one whose newest message isn't known yet", () => {
        const c = chat();
        delete c.lastMessage;
        expect(isDue(build([c]), always, NOW)).toBe(false);
    });
    it("one with a reminder, even a past one", () => {
        const reminders = [{ chatId: "a", messageId: "1", at: 1 }];
        expect(isDue(build([chat()], [], { labels: [], reminders }), always, NOW)).toBe(false);
    });
    it("a merged chat with an unread member, or one that can't be seen here", () => {
        expect(isDue(build([chat(), chat({ id: "b" })], both), always, NOW)).toBe(true);
        expect(isDue(build([chat(), chat({ id: "b", unread: 1 })], both), always, NOW)).toBe(false);
        expect(isDue(build([chat()], both), always, NOW)).toBe(false);
    });
});

describe("a chat that came back", () => {
    it("starts its quiet time again", () => {
        expect(due({}, QUIET, NOW - 99)).toBe(false);
        expect(due({}, QUIET, NOW - 100)).toBe(true);
    });
    it("stays although it was answered before, until it is answered again", () => {
        expect(due(mine(NOW - 500), ANSWERED, NOW - 400)).toBe(false);
        expect(due(mine(NOW - 300), ANSWERED, NOW - 400)).toBe(true);
    });
    it.each<[string, Partial<Chat>]>([
        ["the archive", { archived: true }],
        ["low priority", { lowPriority: true }],
        ["being snoozed", { snoozedUntil: 5 }],
        ["the pins", { pinOrder: 1 }],
    ])("is noticed when it comes from %s", (_, o) => {
        const [before, now] = [placesNow([build([chat(o)])]), placesNow([build([chat()])])];
        expect(cameBack(before, now)).toEqual(["a"]);
        expect(cameBack(now, before)).toEqual([]);
        expect(cameBack(now, now)).toEqual([]);
    });
    it("isn't one that a new message brought back, or one seen for the first time", () => {
        const now = placesNow([build([chat()])]);
        expect(cameBack(placesNow([build([chat({ archived: true, lastActivity: 1 })])]), now)).toEqual([]);
        expect(cameBack(new Map(), now)).toEqual([]);
    });
});
