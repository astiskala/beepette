import { expect, it } from "vitest";
import { activity, newlyActive } from "./alerts.ts";
import type { Conversation } from "./inbox.ts";

const chat = (id: string, extra: Partial<Conversation> = {}) =>
    ({
        id,
        unread: 1,
        mentions: 0,
        lastActivity: 20,
        archived: false,
        muted: false,
        lowPriority: false,
        ...extra,
    }) as Conversation;
const ids = (list: Conversation[], before: Conversation[] = [], since = 10, requests = false) =>
    newlyActive(activity(before), list, since, requests).map((c) => c.id);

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
    expect(ids([request, ...others], [], 10, true)).toEqual(["request"]);
});
it("lets a mention through a mute", () => expect(ids([chat("a", { muted: true, mentions: 1 })])).toEqual(["a"]));
