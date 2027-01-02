import { capabilitiesFrom } from "./features.ts";
import { describe, expect, it } from "vitest";
import {
    bridgeRecords,
    deliveryOf,
    disappearing,
    hiddenByRule,
    isArchived,
    isFamiliarLabel,
    isFamiliarMerge,
    isRemovalRecordRoom,
    linkedChild,
    mergeLimit,
    mergedMembers,
    moment,
    labelIn,
    networkFrom,
    newMerge,
    reminderIn,
    roleOf,
    roomKind,
    routeOf,
    snoozedIn,
    type Json,
    unlinkedChild,
} from "./formats.ts";

const bridge = (id: string, displayname: string, at: number, extra = {}) => ({
    at,
    content: { protocol: { id, displayname }, ...extra },
});

const plain = { unread: false, at: undefined };

// All three have the form that Beeper Desktop makes.
describe("what the person set in Beeper", () => {
    const relation = { rel_type: "com.beeper.message_reminder", room_id: "!a", event_id: "$b" };
    it("reads a reminder about one message, and nothing that only resembles one", () => {
        const good = { "com.beeper.relates_to": relation, remind_at_ms: 1_800_000_000_000 };
        expect(reminderIn(good)).toEqual({ chatId: "!a", messageId: "$b", at: 1_800_000_000_000 });
        const bad = [
            {},
            { ...good, remind_at_ms: "soon" },
            { ...good, remind_at_ms: 0 },
            { ...good, remind_at_ms: 1e300 },
            { remind_at_ms: 1_800_000_000_000 },
            { ...good, "com.beeper.relates_to": { ...relation, rel_type: "m.thread" } },
            { ...good, "com.beeper.relates_to": { ...relation, event_id: 5 } },
        ];
        for (const content of bad) expect(reminderIn(content)).toBeUndefined();
    });
    it("reads until when a chat is snoozed", () => {
        expect(snoozedIn({ snoozed_until_ms: 1_800_000_000_000 })).toBe(1_800_000_000_000);
        for (const none of [{}, { snoozed_until_ms: null }, { snoozed_until_ms: 0 }, { snoozed_until_ms: 1e300 }]) {
            expect(snoozedIn(none)).toBeUndefined();
        }
    });
    it("knows a label from other spaces, and takes a colour only if it is a small number", () => {
        const create = { type: "m.space", "com.beeper.label": true };
        expect(labelIn(create, { color_index: 8 })).toEqual({ colour: 8 });
        for (const color of [{}, { color_index: "red" }, { color_index: 99 }, { color_index: 1.5 }]) {
            expect(labelIn(create, color)).toEqual({});
        }
        expect(labelIn({ type: "m.space" }, {})).toBeUndefined();
        expect(labelIn({ type: "m.space", "com.beeper.label": "yes" }, {})).toBeUndefined();
    });
});

describe("networks", () => {
    // One connection can appear under both names.
    it("treats a renamed bridge as one network and uses the newest name", () => {
        const records = bridgeRecords([bridge("linkedin", "LinkedIn Messages", 1), bridge("linkedin", "LinkedIn", 2)]);
        expect(routeOf(records)).toEqual({ state: "clear", accountId: "linkedin" });
        expect(records[0]!.name).toBe("LinkedIn");
    });
    it("treats Google Messages' SMS and RCS chats as one network, so moving between them is no conflict", () => {
        const sms = bridge("gmessages-sms", "Google Messages (SMS)", 1);
        const rcs = bridge("gmessages-rcs", "Google Messages (RCS)", 2);
        for (const events of [[sms], [rcs], [sms, rcs]]) {
            expect(routeOf(bridgeRecords(events))).toEqual({ state: "clear", accountId: "gmessages" });
        }
        expect(routeOf(bridgeRecords([bridge("other-sms", "Other", 1)]))).toMatchObject({ accountId: "other-sms" });
    });
    it("reports different networks as a conflict, and no network as unknown", () => {
        expect(routeOf(bridgeRecords([bridge("a", "A", 1), bridge("b", "B", 2)]))).toEqual({
            state: "conflict",
            names: ["A", "B"],
        });
        expect(routeOf(bridgeRecords([{ at: 1, content: {} }]))).toEqual({ state: "unknown" });
    });
    it("reports two of the person's accounts on one network as a conflict, and so one that is no longer named", () => {
        const on = (receiver: string | undefined, at: number) =>
            bridge("wa", "WhatsApp", at, { channel: receiver ? { "fi.mau.receiver": receiver } : {} });
        const conflict = { state: "conflict", names: ["WhatsApp"] };
        expect(routeOf(bridgeRecords([on("1", 1), on("2", 2)]))).toEqual(conflict);
        expect(routeOf(bridgeRecords([on("1", 1), on(undefined, 2)]))).toEqual(conflict);
        expect(routeOf(bridgeRecords([on("1", 1), on("1", 2)]))).toMatchObject({ state: "clear" });
        // A chat can keep a record from before the bridge named the account.
        expect(routeOf(bridgeRecords([on(undefined, 1), on("1", 2), on("1", 3)]))).toMatchObject({ state: "clear" });
        expect(routeOf(bridgeRecords([on("2", 1), on(undefined, 2), on("1", 3)]))).toEqual(conflict);
        expect(routeOf(bridgeRecords([on(undefined, 1)]))).toMatchObject({ state: "clear" });
    });
    it("doesn't take a network's name for proof of which one it is", () => {
        const named = { at: 2, content: { protocol: { displayname: "WhatsApp" } } };
        expect(routeOf(bridgeRecords([named]))).toEqual({ state: "unknown" });
        expect(routeOf(bridgeRecords([bridge("wa", "WhatsApp", 1), named]))).toEqual({ state: "unknown" });
    });
    it("takes a chat for direct only when the bridge says so, as it leaves the type of a group out", () => {
        const group = (type?: string) =>
            bridgeRecords([bridge("a", "A", 1, type ? { "com.beeper.room_type.v2": type } : {})])[0]!.group;
        expect([group("dm"), group("group_dm"), group()]).toEqual([false, true, true]);
    });
    it("gives one name to a network that goes by several, and a badge to unknown ones", () => {
        expect(networkFrom("gmessages", "Google Messages (RCS)").name).toBe("Google Messages");
        expect(networkFrom("unknown", "Google Messages (RCS)").name).toBe("Google Messages");
        expect(networkFrom("newchat", "New Chat")).toMatchObject({ name: "New Chat", short: "Ne" });
    });
    it("prefers a known protocol identifier when the display name suggests another network", () => {
        expect(networkFrom("signal", "WhatsApp").name).toBe("Signal");
    });
});

describe("chats kept out of the inbox", () => {
    const record = (extra: object) => bridgeRecords([bridge("discordgo", "Discord", 1, extra)])[0]!;
    it("knows a message request", () => {
        expect(record({ channel: { "com.beeper.message_request": true } }).request).toBe(true);
        expect(record({ channel: { "com.beeper.message_request": "yes" } }).request).toBe(false);
        expect(record({}).request).toBe(false);
    });
    it("follows the person's rule for a server first, then for the network", () => {
        const { places } = record({ "com.beeper.bridge_name": "discordgo", network: { id: "*12" } });
        const hidden = (visibility: unknown, group = true) => hiddenByRule({ visibility }, places, group);
        expect(hidden({ "discordgo.*12": "none" })).toBe(true);
        expect(hidden({ "discordgo.*99": "none" })).toBe(false);
        expect(hidden({ discordgo: "none" })).toBe(true);
        expect(hidden({ discordgo: "none", "discordgo.*12": "all" })).toBe(false);
        expect([hidden({ discordgo: "dmOnly" }), hidden({ discordgo: "dmOnly" }, false)]).toEqual([true, false]);
        expect([hidden({ discordgo: "later" }), hidden(undefined), hidden("none")]).toEqual([false, false, false]);
    });
    it("hides nothing for a chat without a bridge name", () => {
        expect(hiddenByRule({ visibility: { undefined: "none", "": "none" } }, record({}).places, true)).toBe(false);
    });
});

describe("rooms", () => {
    it("takes only rooms without a type as chats, so Beeper's own records stay out", () => {
        const types = [
            "com.beeper.reminders",
            "com.beeper.bookmarks",
            "com.beeper.blasts",
            "com.beeper.transcriptions",
        ];
        expect(types.map((type) => roomKind({ type }))).toEqual(types.map(() => "space"));
        expect([roomKind({}), roomKind({ type: "" })]).toEqual(["chat", "chat"]);
    });
    it("tells chats, merged chats and spaces apart", () => {
        expect([{ type: "com.beeper.union" }, { type: "m.space", "com.beeper.label": true }, {}].map(roomKind)).toEqual(
            ["merged", "space", "chat"],
        );
    });
    it("treats Beeper's own type for a bridged chat as a chat", () =>
        expect(roomKind({ type: "com.beeper.local" })).toBe("chat"));
    it("drops removed or malformed members from a merged chat", () => {
        expect(
            mergedMembers([
                { id: "a", content: { via: ["x"] } },
                { id: "b", content: {} },
                { id: "c", content: { via: [] } },
                { id: "d", content: { via: ["x", 42] } },
                { id: "e", content: { via: [" "] } },
                { id: "f", content: { via: "example.org" } },
                { id: "", content: { via: ["x"] } },
            ]),
        ).toEqual(["a"]);
    });
    it("recognizes the removal-record room only with matching creator-authored metadata and no bridge", () => {
        const title = "Removed from Beeper";
        const topic = "This room is for storing message removal records generated by your Beeper client";
        expect(isRemovalRecordRoom(title, topic, true, false)).toBe(true);
        expect(isRemovalRecordRoom(title, `${topic}.`, true, false)).toBe(true);
        expect(isRemovalRecordRoom(title, "A normal chat topic", true, false)).toBe(false);
        expect(isRemovalRecordRoom(title, undefined, true, false)).toBe(false);
        expect(isRemovalRecordRoom("Another room", topic, true, false)).toBe(false);
        expect(isRemovalRecordRoom(title, topic, false, false)).toBe(false);
        expect(isRemovalRecordRoom(title, topic, true, true)).toBe(false);
    });
    it("trusts explicit bot markers, not names", () => {
        expect(roleOf("@linkedinbot:x", "@me:x", {}, [])).toBe("person");
        expect(roleOf("@b:x", "@me:x", { "com.beeper.bridge.is_bridge_bot": true }, [])).toBe("bridge bot");
        expect(roleOf("@b:x", "@me:x", {}, ["@b:x"])).toBe("bridge bot");
        expect(roleOf("@me:x", "@me:x", {}, [])).toBe("self");
    });
});

describe("archive", () => {
    it("compares server order when both sides have it", () => {
        expect(isArchived({ at_order: 5 }, { at: 99, order: 5 }, false, plain)).toBe(true);
        expect(isArchived({ at_order: 5 }, { at: 1, order: 6 }, false, plain)).toBe(false);
    });
    it("falls back to time, and only for read chats", () => {
        expect(isArchived({ updated_ts: 10 }, { at: 9 }, false, plain)).toBe(true);
        expect(isArchived({ updated_ts: 10 }, { at: 9 }, true, plain)).toBe(false);
        expect(isArchived({ updated_ts: 10 }, { at: 11 }, false, plain)).toBe(false);
    });
    it("goes by time when the chat held nothing Beeper could count when it was archived", () => {
        const done = { updated_ts: 10, at_order: Number.MIN_SAFE_INTEGER };
        expect(isArchived(done, { at: 9, order: 6 }, false, plain)).toBe(true);
        expect(isArchived(done, { at: 11, order: 6 }, false, plain)).toBe(false);
    });
    it("comes back when marked unread after it was archived", () => {
        const newest = { at: 1, order: 5 };
        const done = { updated_ts: 10, at_order: 5 };
        expect(isArchived(done, newest, false, { unread: true, at: 11 })).toBe(false);
        expect(isArchived(done, newest, false, { unread: true, at: 9 })).toBe(true);
        expect(isArchived(done, newest, false, { unread: false, at: 11 })).toBe(true);
    });
    it("is not archived without a marker", () => expect(isArchived({}, undefined, false, plain)).toBe(false));
});

it("never claims delivery that the bridge didn't report", () => {
    const states = [
        { status: "SUCCESS" },
        { status: "SUCCESS", delivered_to_users: ["@a:x"] },
        { status: "FAIL_PERMANENT" },
        { status: "PENDING" },
        { status: "NEW" },
    ];
    expect(states.map(deliveryOf)).toEqual(["sent", "delivered", "failed", "sending", undefined]);
});

it("doesn't call a message failed when nobody knows whether it arrived", () => {
    const because = (reason: string) => deliveryOf({ status: "FAIL_RETRIABLE", reason });
    expect(because("m.event_too_old")).toBe("unknown");
    expect(because("m.bridge_unavailable")).toBe("unknown");
    expect(because("m.no_permission")).toBe("failed");
});

describe("network features", () => {
    it("offers only what the network declares", () => {
        expect(capabilitiesFrom({ reply: 2, reaction: 1, edit: 0, delete: -2, max_text_length: 4096 })).toEqual({
            reply: true,
            react: true,
            edit: false,
            delete: false,
            maxTextLength: 4096,
        });
        expect(capabilitiesFrom({ reply: "2", max_text_length: 0 }).reply).toBe(false);
        expect([2, 1, 0, -1, "2"].map((thread) => capabilitiesFrom({ thread }).thread)).toEqual([
            true,
            true,
            undefined,
            undefined,
            undefined,
        ]);
    });
    it("knows whether polls can be made, and what they may hold", () => {
        expect(capabilitiesFrom({ poll: 2, poll_max_options: 12, poll_option_max_length: 100 }).polls).toEqual({
            maxOptions: 12,
            maxLength: 100,
        });
        expect(capabilitiesFrom({ poll: 1, poll_duplicate_options: 2, poll_max_options: 0 }).polls).toEqual({
            repeats: true,
        });
        expect(capabilitiesFrom({ poll: -1, poll_max_options: 12 })).not.toHaveProperty("polls");
        expect(capabilitiesFrom({ location_message: 2 }).location).toBe(true);
        expect(capabilitiesFrom({ location_message: -1 })).not.toHaveProperty("location");
    });
    it("reads which files, formatting and time limits apply, and skips what is turned down", () => {
        const can = capabilitiesFrom({
            edit: 2,
            edit_max_age: 900,
            delete_max_age: 172_800,
            allowed_reactions: ["👍", 3],
            formatting: { bold: 2, underline: 2, italic: -1, inline_link: 1 },
            file: {
                "m.image": { mime_types: { "image/png": 2, "image/gif": -2 }, caption: 2, max_caption_length: 100 },
                "m.video": { mime_types: { "video/mp4": -1 }, caption: 2 },
                "fi.mau.gif": { mime_types: { "video/mp4": 2, "image/gif": -2 }, caption: 2 },
                "org.matrix.msc3245.voice": { mime_types: { "audio/ogg; codecs=opus": 2 }, max_duration: 60 },
                "m.file": { mime_types: { "*/*": 1 }, caption: -1, max_size: 1000 },
            },
        });
        expect(can).toMatchObject({ editSeconds: 900, deleteSeconds: 172_800, reactions: ["👍"] });
        expect(can.formatting).toEqual(["b", "a"]);
        expect(can.files).toEqual({
            image: { types: ["image/png"], caption: true, maxCaption: 100 },
            gif: { types: ["video/mp4"], caption: true },
            voice: { types: ["audio/ogg; codecs=opus"], caption: false, maxSeconds: 60 },
            file: { types: ["*/*"], caption: false, maxBytes: 1000 },
        });
    });
});

describe("changing merged chats", () => {
    const me = "@me:s";
    const union = { type: "com.beeper.union", "com.beeper.union": true };
    const record = (type: string, content: object, key = "", sender = me) => ({
        type,
        key,
        sender,
        content: content as Json,
    });
    const usual = [
        record("m.room.create", union),
        record("m.room.member", { membership: "join" }, me),
        record("m.space.child", { via: ["s"] }, "!a:s"),
        record("m.space.child", {}, "!gone:s"),
        record("com.beeper.derive_dm_sender_names", { enabled: true }),
    ];
    it("knows the form Beeper makes, whatever else is recorded beside it", () =>
        expect(isFamiliarMerge(usual, me)).toBe(true));
    it.each([
        ["a room that isn't a merged chat", [record("m.room.create", {})]],
        ["one without Beeper's mark", [record("m.room.create", { type: "com.beeper.union" })]],
        ["one without a creation record", []],
        ["one someone else made", [record("m.room.create", union, "", "@you:s")]],
        [
            "one with someone else in it",
            [...usual, record("m.room.member", { membership: "join" }, "@you:s", "@you:s")],
        ],
        ["one with a list it can't read", [...usual, record("m.space.child", { via: "s" }, "!b:s")]],
        ["one with an empty list", [...usual, record("m.space.child", { via: [] }, "!b:s")]],
        ["one that was replaced", [...usual, record("m.room.tombstone", { replacement_room: "!n:s" })]],
    ])("leaves alone %s", (_what, state) => expect(isFamiliarMerge(state, me)).toBe(false));
    it("changes only the person's own labels, in the form Beeper makes", () => {
        const label = (content: Json, sender = me) => record("m.room.create", content, "", sender);
        const mark = { type: "m.space", "com.beeper.label": true };
        const child = record("m.space.child", { via: ["s"] }, "!a:s");
        expect(isFamiliarLabel([label(mark), child], me)).toBe(true);
        expect(isFamiliarLabel([label(mark, "@you:s"), child], me)).toBe(false);
        expect(isFamiliarLabel([label({ type: "m.space" }), child], me)).toBe(false);
        expect(isFamiliarLabel([label(mark), record("m.space.child", { via: "s" }, "!a:s")], me)).toBe(false);
        expect(isFamiliarLabel(usual, me)).toBe(false);
    });
    it("adds and takes out a chat without touching fields it doesn't know", () => {
        expect(linkedChild({ later: 1 }, "s")).toEqual({ later: 1, via: ["s"] });
        expect(unlinkedChild({ later: 1, via: ["s"] })).toEqual({ later: 1 });
        expect(mergedMembers([{ id: "a", content: unlinkedChild({ via: ["s"] }) }])).toEqual([]);
    });
    it("describes a new one the way Beeper stores it", () => {
        const children = ["!a:s", "!b:s"].map((key) => ({ type: "m.space.child", key, content: { via: ["s"] } }));
        const body = newMerge([{ type: "m.room.name", key: "", content: { name: "Dana" } }, ...children]);
        expect(body).toEqual({
            preset: "private_chat",
            visibility: "private",
            creation_content: union,
            initial_state: [
                { type: "m.room.name", state_key: "", content: { name: "Dana" } },
                { type: "m.space.child", state_key: "!a:s", content: { via: ["s"] } },
                { type: "m.space.child", state_key: "!b:s", content: { via: ["s"] } },
            ],
        });
    });
    it.each([
        [undefined, 1],
        [{}, 1],
        [{ features: { "*": { "max-merge-chats": 3 } } }, 3],
        [{ features: { "*": { "max-merge-chats": 3 }, desktop: { "max-merge-chats": "5" } } }, 5],
        [{ features: { "*": { "max-merge-chats": "-1" } } }, Infinity],
        [{ features: { "*": { "max-merge-chats": "lots" } } }, 1],
    ])("reads how many the plan allows from %j", (flags, limit) => expect(mergeLimit(flags)).toBe(limit));
});

it("keeps times within what a date can hold, so one strange message can't break a chat", () => {
    expect([5, -1, 9e15, NaN].map(moment)).toEqual([5, 0, 8.64e15, 0]);
    const timer = (ms: number) => ({ "com.beeper.disappearing_timer": { type: "after_send", timer: ms } });
    expect([1000, 9e15, -5].map((ms) => disappearing(timer(ms), 1))).toEqual([{ at: 1001 }, {}, {}]);
});
