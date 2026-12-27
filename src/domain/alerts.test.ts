import { expect, it } from "vitest";
import { newIn, seenIn, type AlertRules } from "./alerts.ts";
import type { Conversation } from "./inbox.ts";
import type { Chat } from "./types.ts";

const RULES: AlertRules = { wanted: "all", requests: false, silent: [], networkOf: (c) => c.id.split("/")[0] };
/** One chat, or a merged one from the parts given, each as a network with what is there. */
const chat = (id: string, extra: Partial<Conversation> = {}, parts: Record<string, Partial<Chat>> = { [id]: {} }) => {
    const base = { unread: 1, mentions: 0, lastActivity: 20, archived: false, muted: false, lowPriority: false };
    const { unread, mentions, lastActivity } = { ...base, ...extra };
    const chats = Object.entries(parts).map(([part, x]) => ({ id: part, unread, mentions, lastActivity, ...x }));
    return { ...base, id, group: false, ...extra, chats } as unknown as Conversation;
};
const ids = (list: Conversation[], before: Conversation[] = [], since = 10, rules: Partial<AlertRules> = {}) =>
    list.flatMap((c) => newIn(c, seenIn(before), since, { ...RULES, ...rules })?.id ?? []);

it("announces new unread messages once", () => {
    expect(ids([chat("a")])).toEqual(["a"]);
    expect(ids([chat("a")], [chat("a")])).toEqual([]);
    expect(ids([chat("a", { lastActivity: 21 })], [chat("a")])).toEqual(["a"]);
});
it("stays quiet about old, read, archived, muted and low priority chats", () => {
    expect(
        ids([
            chat("old", { lastActivity: 9 }),
            chat("read or mine", { unread: 0 }),
            chat("archived", { archived: true }),
            chat("muted", { muted: true }),
            chat("low", { lowPriority: true }),
            chat("request", { aside: "request" }),
            chat("snoozed", { snoozedUntil: 99, mentions: 1 }),
        ]),
    ).toEqual([]);
});
it("announces message requests if the person wants that, but not other quiet chats", () => {
    const request = chat("request", { aside: "request" });
    const others = [chat("hidden", { aside: "hidden" }), chat("muted", { aside: "request", muted: true })];
    expect(ids([request, ...others], [], 10, { requests: true })).toEqual(["request"]);
});
it("lets a mention through a mute, but not the messages after it", () => {
    const mentioned = chat("a", { muted: true, mentions: 1 });
    expect(ids([mentioned])).toEqual(["a"]);
    expect(ids([{ ...mentioned, ...chat("a", { muted: true, mentions: 1, lastActivity: 30 }) }], [mentioned])).toEqual(
        [],
    );
    expect(ids([chat("a", { muted: true, mentions: 2, lastActivity: 30 })], [mentioned])).toEqual(["a"]);
});
it("keeps to direct chats and mentions, or to mentions alone", () => {
    const all = [chat("direct"), chat("group", { group: true }), chat("named", { group: true, mentions: 1 })];
    expect(ids(all, [], 10, { wanted: "direct" })).toEqual(["direct", "named"]);
    expect(ids(all, [], 10, { wanted: "mentions" })).toEqual(["named"]);
});
it("notices a mention that is only counted after its message was seen", () => {
    const before = chat("a", { group: true });
    expect(ids([chat("a", { group: true, mentions: 1 })], [before], 10, { wanted: "mentions" })).toEqual(["a"]);
});
it("says nothing about a silent network, also within a merged chat", () => {
    const parts = { "signal/1": { lastActivity: 30, mentions: 1 }, "whatsapp/1": { lastActivity: 20 } };
    const merged = chat("m", {}, parts);
    expect(ids([merged])).toEqual(["signal/1"]);
    expect(ids([merged], [], 10, { silent: ["signal"] })).toEqual(["whatsapp/1"]);
    expect(ids([merged], [], 10, { silent: ["signal", "whatsapp"] })).toEqual([]);
});
