import { describe, expect, it } from "vitest";
import { isUnanswered, narrow, type Filter } from "./filter.ts";
import type { Conversation } from "./inbox.ts";
import type { Chat } from "./types.ts";

const theirs = { at: 5, mine: false };
const mine = { at: 9, mine: true };
/** A conversation with one chat for each newest message. */
const convo = (id: string, last: Chat["lastMessage"][], group = false) =>
    ({ id, group, chats: last.map((lastMessage) => ({ lastMessage })) }) as unknown as Conversation;

describe("unanswered chats", () => {
    it("are those where someone else wrote last", () => {
        expect(isUnanswered(convo("a", [theirs]))).toBe(true);
        expect(isUnanswered(convo("a", [mine]))).toBe(false);
    });
    it("leave out chats that are empty or whose newest message isn't known", () => {
        expect(isUnanswered(convo("a", ["none"]))).toBe(false);
        expect(isUnanswered(convo("a", [undefined]))).toBe(false);
    });
    it("go by the newest message in any chat of a merged one, whatever their order", () => {
        expect(isUnanswered(convo("a", [theirs, mine]))).toBe(false);
        expect(isUnanswered(convo("a", [mine, theirs]))).toBe(false);
        expect(isUnanswered(convo("a", [mine, { at: 10, mine: false }, "none"]))).toBe(true);
    });
});

describe("the filter", () => {
    const list = {
        pinned: [convo("pinned", [theirs]), convo("pinned group", [mine], true)],
        rest: [convo("answered", [mine]), convo("group", [theirs], true), convo("draft", [mine])],
    };
    const ids = (filter: Filter, openId?: string) => {
        const { pinned, rest } = narrow(list, filter, new Set(["draft", "pinned group"]), openId);
        return [pinned, rest].map((l) => l.map((c) => c.id));
    };
    it("leaves everything in place when it is off", () => {
        expect(ids({})).toEqual([
            ["pinned", "pinned group"],
            ["answered", "group", "draft"],
        ]);
    });
    it("shows only one kind of chat, pinned or not", () => {
        expect(ids({ who: "direct" })).toEqual([["pinned"], ["answered", "draft"]]);
        expect(ids({ who: "groups" })).toEqual([["pinned group"], ["group"]]);
        expect(ids({ what: "unanswered" })).toEqual([["pinned"], ["group"]]);
        expect(ids({ what: "drafts" })).toEqual([["pinned group"], ["draft"]]);
    });
    it("shows unread chats, also those marked by hand, and keeps the open one after it is read", () => {
        const chats = (["new", "marked", "read"] as const).map((id) => ({
            ...convo(id, [theirs]),
            unread: id === "new" ? 2 : 0,
            markedUnread: id === "marked",
        }));
        const left = (openId?: string) =>
            narrow({ pinned: [], rest: chats }, { what: "unread" }, new Set(), openId).rest.map((c) => c.id);
        expect(left()).toEqual(["new", "marked"]);
        expect(left("read")).toEqual(["new", "marked", "read"]);
    });
    it("combines both parts", () => {
        expect(ids({ who: "direct", what: "unanswered" })).toEqual([["pinned"], []]);
        expect(ids({ who: "groups", what: "drafts" })).toEqual([["pinned group"], []]);
    });
    it("keeps the open chat once it is answered, but not one of the other kind", () => {
        expect(ids({ what: "unanswered" }, "answered")).toEqual([["pinned"], ["answered", "group"]]);
        expect(ids({ who: "groups", what: "unanswered" }, "answered")).toEqual([[], ["group"]]);
    });
});
