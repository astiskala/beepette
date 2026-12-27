import { describe, expect, it } from "vitest";
import {
    buildConversations,
    canMerge,
    listFor,
    membersShown,
    mergeOptions,
    searchConversations,
    unreadTotals,
    type Conversation,
    type Directory,
    type View,
} from "./inbox.ts";
import { resolveRoute, type RouteInput } from "./route.ts";
import { dayFrom, fieldOf, firstNew, joinPages, layoutTimeline, messageOn, withoutDeleted } from "./timeline.ts";
import type { Chat, Message } from "./types.ts";

const dir: Directory = {
    networks: new Map([
        ["a", { id: "a", name: "A", short: "Aa", hue: 0 }],
        ["b", { id: "b", name: "B", short: "Bb", hue: 9 }],
    ]),
    accounts: new Map([
        ["a1", { id: "a1", networkId: "a", label: "A" }],
        ["b1", { id: "b1", networkId: "b", label: "B" }],
    ]),
};
const chat = (id: string, o: Partial<Chat> = {}): Chat => ({
    id,
    name: id,
    group: false,
    route: { state: "clear", accountId: "a1" },
    participants: [],
    capabilities: {},
    archived: false,
    lowPriority: false,
    muted: false,
    unread: 0,
    markedUnread: false,
    mentions: 0,
    lastActivity: 1,
    preview: id,
    ...o,
});
const B = { state: "clear", accountId: "b1" } as const;
const pair = [
    chat("x", { lastActivity: 5, unread: 1, archived: true }),
    chat("y", { route: B, lastActivity: 9, unread: 2 }),
];
const merged = (chats = pair, ids = ["x", "y"]) =>
    buildConversations(chats, [{ id: "m", name: "M", chatIds: ids }], dir)[0]!;

describe("reminders, snoozed chats and labels", () => {
    const later = { snoozedUntil: 50 };
    const ids = (all: ReturnType<typeof buildConversations>, view: View, label?: string) => {
        const { pinned, rest } = listFor(all, view, label ? { label } : {});
        return [...pinned, ...rest].map((c) => c.id);
    };
    it("keeps a snoozed chat out of the inbox, even a pinned one, and lists it on its own", () => {
        const all = buildConversations(
            [chat("a", { ...later, unread: 2 }), chat("p", { ...later, pinOrder: 1 }), chat("z")],
            [],
            dir,
        );
        expect(ids(all, "inbox")).toEqual(["z"]);
        expect(ids(all, "unread")).toEqual([]);
        expect(ids(all, "snoozed")).toEqual(["p", "a"]);
        expect(unreadTotals(all).all).toBe(0);
    });
    it("snoozes a merged chat only as a whole, until the first of its chats is back", () => {
        const two = (x: Partial<Chat>, y: Partial<Chat>, own = {}) =>
            buildConversations(
                [chat("x", x), chat("y", y)],
                [{ id: "m", name: "M", chatIds: ["x", "y"], ...own }],
                dir,
            )[0]!;
        expect(two(later, {}).snoozedUntil).toBeUndefined();
        expect(two(later, { snoozedUntil: 90 }).snoozedUntil).toBe(50);
        expect(two({}, {}, later).snoozedUntil).toBe(50);
    });
    it("lists the chats of a label, by themselves or as a part of a merged chat", () => {
        const labels = [
            { id: "l", name: "Trip", chatIds: ["y", "z", "gone"] },
            { id: "k", name: "Work", chatIds: ["m"] },
        ];
        const all = buildConversations(
            [...pair, chat("z"), chat("w")],
            [{ id: "m", name: "M", chatIds: ["x", "y"] }],
            dir,
            { labels, reminders: [] },
        );
        expect(ids(all, "inbox", "l")).toEqual(["m", "z"]);
        expect(ids(all, "inbox", "k")).toEqual(["m"]);
        expect(all.find((c) => c.id === "w")?.labels).toEqual([]);
        expect(unreadTotals(all).byLabel).toEqual(
            new Map([
                ["l", 1],
                ["k", 1],
            ]),
        );
    });
    it("shows the first reminder of a chat", () => {
        const reminders = [
            { chatId: "x", messageId: "1", at: 9 },
            { chatId: "y", messageId: "2", at: 4 },
        ];
        const merging = [{ id: "m", name: "M", chatIds: ["x", "y"] }];
        const all = buildConversations([...pair, chat("z")], merging, dir, { labels: [], reminders });
        expect(all.map((c) => c.remindAt)).toEqual([4, undefined]);
    });
});

describe("inbox", () => {
    it("shows a merged chat in place of its members", () => {
        const all = buildConversations([...pair, chat("z")], [{ id: "m", name: "M", chatIds: ["x", "y"] }], dir);
        expect(all.map((c) => c.id)).toEqual(["m", "z"]);
        expect(all[0]).toMatchObject({ unread: 3, archived: false, preview: "y", networkIds: ["b", "a"], missing: 0 });
    });
    it("counts members it cannot see and ignores a merged chat with none left", () => {
        expect(merged(pair, ["x", "y", "gone"]).missing).toBe(1);
        expect(buildConversations(pair, [{ id: "m", name: "M", chatIds: ["gone"] }], dir).map((c) => c.id)).toEqual([
            "x",
            "y",
        ]);
    });
    it("shows the merged chat's own picture, else the first one among its chats", () => {
        const chats = [chat("x"), chat("y", { picture: "face" })];
        expect(merged(chats).picture).toBe("face");
        const own = { id: "m", name: "M", chatIds: ["x", "y"], picture: "own" };
        expect(buildConversations(chats, [own], dir)[0]?.picture).toBe("own");
    });
    it("draws a group without a picture from its members' pictures", () => {
        const someone = (id: string, picture?: string) =>
            ({ id, name: id, role: "person", ...(picture ? { picture } : {}) }) as const;
        const participants = [
            { ...someone("me", "mine"), role: "self" as const },
            someone("a"),
            someone("b", "b"),
            someone("c", "c"),
            someone("d", "d"),
        ];
        const facesOf = (o: Partial<Chat>) =>
            membersShown(buildConversations([chat("x", { participants, ...o })], [], dir)[0]!).map((p) => p.id);
        expect(facesOf({ group: true })).toEqual(["b", "c"]);
        expect(facesOf({ group: true, participants: participants.slice(0, 3) })).toEqual([]);
        expect(facesOf({ group: true, picture: "own" })).toEqual([]);
        expect(facesOf({ group: false })).toEqual([]);
    });
    it("counts each missing member once and does not treat repeated visible members as missing", () => {
        const result = merged(pair, ["x", "x", "y", "gone", "gone"]);
        expect(result.chats.map((c) => c.id)).toEqual(["y", "x"]);
        expect(result.missing).toBe(1);
        expect(result.unread).toBe(3);
    });
    it("never lists one chat in two merged chats", () => {
        const all = buildConversations(
            pair,
            [
                { id: "m", name: "", chatIds: ["x", "y"] },
                { id: "n", name: "N", chatIds: ["y"] },
            ],
            dir,
        );
        expect(all.map((c) => c.id)).toEqual(["m"]);
    });
    it("orders pins by pin order and the rest by time", () => {
        const all = buildConversations(
            [
                chat("old", { lastActivity: 1 }),
                chat("new", { lastActivity: 8 }),
                chat("p2", { pinOrder: 2 }),
                chat("p1", { pinOrder: 1 }),
            ],
            [],
            dir,
        );
        const r = listFor(all, "inbox");
        expect([r.pinned, r.rest].map((l) => l.map((c) => c.id))).toEqual([
            ["p1", "p2"],
            ["new", "old"],
        ]);
    });
    it("keeps a pinned chat out of the archive", () => {
        const all = buildConversations([chat("p", { archived: true, pinOrder: 1 })], [], dir);
        expect(listFor(all, "archive").rest).toEqual([]);
        expect(listFor(all, "inbox").pinned).toHaveLength(1);
    });
    it("filters by network, and leaves chats without a clear network in the main list only", () => {
        const all = buildConversations(
            [chat("a"), chat("b", { route: B }), chat("u", { route: { state: "unknown" } })],
            [],
            dir,
        );
        expect(listFor(all, "inbox", { network: "b" }).rest.map((c) => c.id)).toEqual(["b"]);
        expect(listFor(all, "inbox").rest).toHaveLength(3);
    });
    it("keeps message requests and hidden chats out of the inbox and totals, and shows the hidden ones under their network", () => {
        const all = buildConversations(
            [
                chat("a", { unread: 1 }),
                chat("r", { unread: 1, aside: "request" }),
                chat("h", { unread: 1, aside: "hidden" }),
                chat("p", { aside: "hidden", pinOrder: 1 }),
            ],
            [],
            dir,
        );
        const names = (view: View, network?: string) =>
            listFor(all, view, network ? { network } : {}).rest.map((c) => c.id);
        expect([names("inbox"), names("unread")]).toEqual([["a"], ["a"]]);
        expect(names("inbox", "a")).toEqual(["a", "h"]);
        expect(names("unread", "a")).toEqual(["a", "h"]);
        expect(names("requests", "a")).toEqual(["r"]);
        expect(listFor(all, "inbox").pinned.map((c) => c.id)).toEqual(["p"]);
        expect(unreadTotals(all)).toMatchObject({ all: 1, byNetwork: new Map([["a", 1]]) });
        expect(searchConversations(all, "r").map((c) => c.id)).toEqual(["r"]);
    });
    it("keeps a merged chat in the inbox while any member belongs there", () => {
        const [x, y] = [chat("x", { aside: "request" }), chat("y")];
        expect(merged([x, y], ["x", "y"]).aside).toBeUndefined();
        expect(merged([x], ["x"]).aside).toBe("request");
    });
    it("leaves muted, archived and low priority chats out of totals", () => {
        const all = buildConversations(
            [
                chat("a", { unread: 3 }),
                chat("b", { unread: 1, muted: true }),
                chat("c", { unread: 1, archived: true }),
                chat("d", { unread: 1, lowPriority: true }),
            ],
            [],
            dir,
        );
        expect(unreadTotals(all)).toMatchObject({ all: 1, byNetwork: new Map([["a", 1]]) });
    });
    it("keeps the open chat in the unread list once it is read, but not once it is archived", () => {
        const list = (archived: boolean) =>
            listFor(
                buildConversations([chat("a", { archived }), chat("b", { unread: 1 })], [], dir),
                "unread",
                {},
                "a",
            ).rest.map((c) => c.id);
        expect([list(false), list(true)]).toEqual([["a", "b"], ["b"]]);
    });
    it("finds names without accents, start of name first, archived later", () => {
        const all = buildConversations(
            [
                chat("1", { name: "Mia Søren" }),
                chat("2", { name: "Zoë Rao" }),
                chat("3", { name: "Rao Ltd" }),
                chat("4", { name: "Raoul", archived: true }),
            ],
            [],
            dir,
        );
        expect(searchConversations(all, "zoe").map((c) => c.id)).toEqual(["2"]);
        expect(searchConversations(all, "rao").map((c) => c.id)).toEqual(["3", "4", "2"]);
    });
});

describe("send route", () => {
    const MIN = 60_000;
    /** The newest message of each: x first, then y. */
    const after = (x: [number, boolean], y: [number, boolean]) =>
        merged([x, y].map(([at, mine], i) => ({ ...pair[i]!, lastMessage: { at: at * MIN, mine } })));
    const sentTo = (c: Conversation, input: Partial<RouteInput>) => {
        const route = resolveRoute(c, { now: 100 * MIN, ...input });
        return route.ok ? [route.chatId, route.because] : route.reason;
    };
    it("answers on the network the newest message came in on, default or not", () => {
        expect(sentTo(after([10, false], [20, false]), {})).toEqual(["y", "latest"]);
        expect(sentTo(after([10, false], [20, false]), { preferredChatId: "x" })).toEqual(["y", "latest"]);
    });
    it("stays where the person last wrote, and goes back to the default after half an hour", () => {
        const c = (at: number) => after([10, false], [at, true]);
        expect(sentTo(c(71), { preferredChatId: "x" })).toEqual(["y", "latest"]);
        expect(sentTo(c(70), { preferredChatId: "x" })).toEqual(["x", "default"]);
        expect(sentTo(c(20), {})).toEqual(["y", "latest"]);
    });
    it("never breaks a tie between networks by their order", () => {
        const tied = after([90, false], [90, false]);
        expect(sentTo(tied, { preferredChatId: "x" })).toMatch(/Choose/);
        expect(sentTo(tied, { chosenChatId: "y" })).toEqual(["y", "your choice"]);
        expect(sentTo(tied, { replyToChatId: "x" })).toEqual(["x", "reply"]);
        expect(sentTo(tied, { sent: { chatId: "y", at: 91 * MIN } })).toEqual(["y", "latest"]);
        const latest = after([90, false], [80, true]);
        expect(sentTo(latest, { sent: { chatId: "y", at: 90 * MIN } })).toMatch(/Choose/);
        expect(sentTo(latest, { sent: { chatId: "x", at: 90 * MIN } })).toEqual(["x", "latest"]);
    });
    it("counts a message that is still on its way", () => {
        const c = after([90, false], [20, false]);
        expect(sentTo(c, { sent: { chatId: "y", at: 95 * MIN } })).toEqual(["y", "latest"]);
        expect(sentTo(c, { sent: { chatId: "y", at: 80 * MIN } })).toEqual(["x", "latest"]);
        expect(sentTo(c, { sent: { chatId: "gone", at: 95 * MIN } })).toEqual(["x", "latest"]);
    });
    const empty = merged(pair.map((x) => ({ ...x, lastMessage: "none" as const })));
    it("asks while the newest message of one of its chats isn't known, default or not", () => {
        const c = after([10, false], [20, false]);
        const withX = (x: Chat) => ({ ...c, chats: c.chats.map((m) => (m.id === "x" ? x : m)) }) as Conversation;
        const half = withX(chat("x"));
        expect(sentTo(half, {})).toMatch(/Choose/);
        expect(sentTo(half, { preferredChatId: "y" })).toMatch(/Choose/);
        expect(sentTo(withX(chat("x", { lastMessage: "none" })), {})).toEqual(["y", "latest"]);
    });
    it("asks when a message is dated in the future, which would hold every later one to its network", () => {
        const c = (at: number) => after([90, false], [at, false]);
        expect(sentTo(c(500), {})).toMatch(/Choose/);
        expect(sentTo(c(500), { sent: { chatId: "x", at: 100 * MIN } })).toMatch(/Choose/);
        // A clock may be a little off.
        expect(sentTo(c(102), {})).toEqual(["y", "latest"]);
    });
    it("asks when it can't tell what came last", () => {
        expect(resolveRoute(empty, { now: 0 })).toMatchObject({ ok: false, canChoose: true });
        expect(resolveRoute({ ...after([1, false], [2, false]), missing: 1 }, { now: 0 })).toMatchObject({
            ok: false,
            canChoose: true,
        });
        expect(sentTo(empty, { preferredChatId: "x" })).toEqual(["x", "default"]);
        expect(sentTo(empty, { preferredChatId: "gone" })).toMatch(/Choose/);
    });
    it("never picks another network because the right one is blocked", () => {
        const c = after([10, false], [20, false]);
        const blocked = { ...c, chats: c.chats.map((x) => (x.id === "y" ? { ...x, route: { state: "unknown" } } : x)) };
        expect(resolveRoute(blocked as Conversation, { now: 100 * MIN })).toMatchObject({ ok: false, canChoose: true });
    });
    it("keeps the person's choice when another network becomes active", () =>
        expect(sentTo(after([10, false], [99, false]), { chosenChatId: "x" })).toEqual(["x", "your choice"]));
    it("replies on the network of the message, over an earlier choice", () =>
        expect(resolveRoute(merged(), { now: 0, chosenChatId: "x", replyToChatId: "y" })).toMatchObject({
            ok: true,
            chatId: "y",
            because: "reply",
        }));
    it("refuses instead of falling back when the choice or reply is gone", () => {
        expect(resolveRoute(merged(), { now: 0, chosenChatId: "gone" }).ok).toBe(false);
        expect(resolveRoute(merged(), { now: 0, chosenChatId: "x", replyToChatId: "gone" }).ok).toBe(false);
    });
    it.each([{ state: "unknown" }, { state: "conflict", names: ["A", "B"] }] as const)(
        "refuses a chat whose route is $state",
        (route) => {
            const [c] = buildConversations(
                [
                    chat("q", {
                        route: route.state === "conflict" ? { state: "conflict", names: [...route.names] } : route,
                    }),
                ],
                [],
                dir,
            );
            expect(resolveRoute(c!, { now: 0 })).toMatchObject({ ok: false, canChoose: false });
        },
    );
});

const msg = (id: string, chatId: string, at: number, o: Partial<Message> = {}): Message => ({
    id,
    chatId,
    senderId: "s",
    senderName: "S",
    mine: false,
    at,
    body: { kind: "text", text: id },
    ...o,
});

const shown = (...lists: Message[][]) =>
    joinPages(lists.map((messages) => ({ messages, hasOlder: false }))).messages.map((m) => m.chatId + m.id);

describe("timeline", () => {
    it("interleaves by time without copies and keeps each original chat", () => {
        const out = shown([msg("1", "x", 1), msg("3", "x", 3)], [msg("2", "y", 2), msg("3", "y", 3)]);
        expect(out).toEqual(["x1", "y2", "x3", "y3"]);
    });
    it("keeps the order the server gave each chat, whatever the clocks said", () => {
        expect(shown([msg("1", "x", 200), msg("2", "x", 190), msg("0", "x", 200)])).toEqual(["x1", "x2", "x0"]);
        expect(shown([msg("1", "x", 200), msg("2", "x", 100)], [msg("3", "y", 150), msg("4", "y", 250)])).toEqual([
            "y3",
            "x1",
            "x2",
            "y4",
        ]);
    });
    it("never hides a loaded message of a chat shown by itself, even when more can be loaded", () => {
        const page = { hasOlder: true, messages: [msg("1", "x", 200), msg("2", "x", 190)] };
        expect(joinPages([page]).messages.map((m) => m.id)).toEqual(["1", "2"]);
    });
    it("hides what lies before the point a merged chat has loaded to, and says which chat to load next", () => {
        const x = { hasOlder: true, messages: [msg("1", "x", 100), msg("2", "x", 90)] };
        const y = { hasOlder: true, messages: [msg("0", "y", 10), msg("3", "y", 110)] };
        const joined = joinPages([x, y]);
        expect([joined.messages.map((m) => m.id), joined.next]).toEqual([["1", "2", "3"], [0]]);
        // One still waiting to be sent says nothing about how far a chat has loaded.
        const only = { hasOlder: true, messages: [msg("q", "x", 500, { queuedId: "q" })] };
        expect(joinPages([only, y])).toMatchObject({ next: [0], blank: true });
        expect(joinPages([only, y]).messages.map((m) => m.id)).toEqual(["0", "3", "q"]);
    });
    it("knows the day a date field names", () => {
        const day = dayFrom("2026-02-28");
        expect(new Date(day?.from ?? 0)).toEqual(new Date(2026, 1, 28));
        expect(new Date(day?.to ?? 0)).toEqual(new Date(2026, 2, 1));
        expect(fieldOf(day?.from ?? 0)).toBe("2026-02-28");
        for (const field of ["", "soon", "2026-13-01"]) expect(dayFrom(field)).toBeUndefined();
    });
    it("finds the first message of a day, or the nearest one", () => {
        const day = { from: 100, to: 200 };
        const on = (ats: number[], more = false) => {
            const found = messageOn(
                day,
                ats.map((at) => msg(String(at), "x", at)),
                more,
            );
            return found && [found.message.at, found.fits];
        };
        expect(on([50, 100, 199, 250])).toEqual([100, "day"]);
        expect(on([50, 99, 200, 250])).toEqual([200, "after"]);
        expect(on([200, 250])).toEqual([200, "start"]);
        expect(on([50, 60])).toEqual([60, "before"]);
        expect(on([])).toBeUndefined();
        // Older ones could still be from that day, until one from before it is there.
        expect(on([120, 250], true)).toBeUndefined();
        expect(on([250], true)).toBeUndefined();
        expect(on([99, 120], true)).toEqual([120, "day"]);
    });
    it("doesn't take a message that never left for the start of the past", () => {
        const waiting = msg("q", "x", 10, { queuedId: "q" });
        const day = { from: 100, to: 200 };
        expect(messageOn(day, [waiting, msg("1", "x", 150)], true)).toBeUndefined();
        expect(messageOn(day, [msg("1", "x", 50), waiting], false)?.message.id).toBe("1");
    });
    it("breaks a run when the network changes", () => {
        const rows = layoutTimeline([msg("1", "x", 1), msg("2", "x", 2), msg("3", "y", 3)]);
        expect(rows.map((r) => [r.startsRun, r.endsRun, r.networkChanged])).toEqual([
            [true, false, true],
            [false, true, false],
            [true, true, true],
        ]);
    });
});

describe("merging", () => {
    const one = (o: Partial<Chat>) => buildConversations([chat("x", o)], [], dir)[0]!;
    it("takes direct chats on a clear network that aren't merged or set aside", () => {
        expect(canMerge(one({}))).toBe(true);
        expect(canMerge(one({ group: true }))).toBe(false);
        expect(canMerge(one({ aside: "request" }))).toBe(false);
        expect(canMerge(one({ route: { state: "unknown" } }))).toBe(false);
        expect(canMerge(merged())).toBe(false);
    });
    it("suggests chats with the same name first, even archived ones, then the most recent", () => {
        const all = buildConversations(
            [
                chat("me", { name: "Dana Reyes" }),
                chat("recent", { name: "Farid", lastActivity: 9 }),
                chat("older", { name: "Lena", lastActivity: 5 }),
                chat("same", { name: "dana  réyes", archived: true }),
                chat("group", { name: "Dana Reyes", group: true }),
            ],
            [],
            dir,
        );
        const ids = (query: string) => mergeOptions(all, "Dana Reyes", ["me"], query).map((c) => c.id);
        expect(ids("")).toEqual(["same", "recent", "older"]);
        expect(ids("len")).toEqual(["older"]);
    });
});

describe("message requests", () => {
    const list = (view: "inbox" | "requests" | "archive", o: Partial<Chat>) =>
        listFor(buildConversations([chat("r", o)], [], dir), view).rest.map((c) => c.id);
    it("have a list of their own and stay out of the inbox", () => {
        expect([list("inbox", { aside: "request" }), list("requests", { aside: "request" })]).toEqual([[], ["r"]]);
    });
    it("leaves out ordinary, hidden and archived chats", () => {
        expect(list("requests", {})).toEqual([]);
        expect(list("requests", { aside: "hidden" })).toEqual([]);
        expect(list("requests", { aside: "request", archived: true })).toEqual([]);
    });
});

describe("where new messages start", () => {
    const m = (chatId: string, at: number, mine = false): Message => ({
        id: `${chatId}${at}`,
        chatId,
        senderId: mine ? "me" : "x",
        senderName: "X",
        mine,
        at,
        body: { kind: "text", text: "hi" },
    });
    const list = [m("a", 1), m("b", 2), m("a", 3), m("a", 4, true), m("a", 5), m("b", 6), m("a", 9)];
    it("counts back from the newest message at the time the chat was opened", () => {
        expect(firstNew(list, { a: 1 }, 6)?.at).toBe(5);
        expect(firstNew(list, { a: 2 }, 6)?.at).toBe(3);
    });
    it("takes the earliest place among the chats of a merged one", () => {
        expect(firstNew(list, { a: 1, b: 2 }, 6)?.at).toBe(2);
    });
    it("doesn't count someone joining as a message", () => {
        const joined: Message = { ...m("a", 5.5), change: true };
        expect(firstNew([...list.slice(0, 5), joined, ...list.slice(5)], { a: 2 }, 6)?.at).toBe(3);
    });
    it("says nothing when the first new message isn't loaded, or nothing is new", () => {
        expect(firstNew(list, { a: 7 }, 6)).toBeUndefined();
        expect(firstNew(list, {}, 6)).toBeUndefined();
    });
});

it("leaves out deleted messages, but not one whose deletion may have failed or that the person went to", () => {
    const deleted = { body: { kind: "deleted" } };
    const list = [
        { id: "text", body: { kind: "text", text: "hi" } },
        { id: "gone", ...deleted },
        { id: "mine", ...deleted, delivery: "sent" },
        { id: "failed", ...deleted, delivery: "failed" },
        { id: "unsure", ...deleted, delivery: "unknown" },
        { id: "queued", ...deleted, queuedId: "1" },
        { id: "wanted", ...deleted },
    ] as Message[];
    expect(withoutDeleted(list, (m) => m.id === "wanted").map((m) => m.id)).toEqual([
        "text",
        "failed",
        "unsure",
        "queued",
        "wanted",
    ]);
});
