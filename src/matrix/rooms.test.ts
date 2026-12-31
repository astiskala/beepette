import type { Chat } from "../domain/types.ts";
import * as sdk from "matrix-js-sdk";
import { describe, expect, it } from "vitest";
import type { Json } from "../beeper/formats.ts";
import type { Participant } from "../domain/types.ts";
import { PinOrder } from "./pins.ts";
import * as rooms from "./rooms.ts";
import {
    BOT,
    bridged,
    FRIEND,
    ME,
    member,
    native,
    PEER,
    people,
    state,
    STRANGER,
    testClient,
    testRoom,
} from "./testing.ts";

const room = (events: Json[]) => testRoom(testClient(), events);

describe("the name of a chat", () => {
    const ghost = "@whatsapp_lid-1:beeper.local";
    it("never shows an address, even when two people share a name", async () => {
        const chat = await room([member(ME, "Noor"), member(ghost, "Noor"), bridged()]);
        // The library tells the two apart by adding the address.
        expect(chat.name).toBe(`Noor (${ghost})`);
        expect(rooms.nameOf(chat)).toBe("Noor");
    });
    it("cleans every name in a group", async () => {
        const chat = await room([member(ME, "Me"), member(FRIEND, "Sam"), member(ghost, "Sam")]);
        expect(rooms.nameOf(chat)).toBe("Sam and Sam");
    });
    it("isn't held up by a long name made to look like an address", async () => {
        const name = `Sam (@${":".repeat(60_000)}`;
        const chat = await room([member(ME, "Me"), member(ghost, name)]);
        const start = performance.now();
        expect(rooms.nameOf(chat)).toBe(name);
        // Trying every way to split it takes seconds.
        expect(performance.now() - start).toBeLessThan(200);
    });
    it("keeps a name someone chose, whatever is in it", async () => {
        const name = `Notes (${ghost})`;
        const chat = await room([member(ME, "Me"), member(ghost, "Sam"), state("m.room.name", { name })]);
        expect(rooms.nameOf(chat)).toBe(name);
    });
});

describe("the picture of a chat", () => {
    const face = (id: string) => ({ avatar_url: `mxc://a/${id}` });
    const others = (...list: [string, string][]): Participant[] =>
        list.map(([id, name]) => ({ id, name, role: "person", picture: `mxc://a/${id}` }));
    it("is its own, else the bridge's, else the other person's in a direct chat", async () => {
        const own = state("m.room.avatar", { url: "mxc://a/own" });
        const record = state("m.bridge", { protocol: { id: "x" }, channel: face("bridge") }, "b");
        const dana = others(["dana", "Dana"]);
        expect(rooms.pictureOf(await testRoom(testClient(), [own, record]), "Dana", false, dana)).toBe("mxc://a/own");
        expect(rooms.pictureOf(await testRoom(testClient(), [record]), "Dana", false, dana)).toBe("mxc://a/bridge");
        expect(rooms.pictureOf(await testRoom(testClient(), []), "Dana", false, dana)).toBe("mxc://a/dana");
        expect(rooms.pictureOf(await testRoom(testClient(), []), "Dana", true, dana)).toBeUndefined();
    });
    it("goes by name when the person's own copy on the network is in the chat too", async () => {
        const both = others(["me", "Me Myself"], ["dana", "Dana"]);
        const room = await testRoom(testClient(), []);
        expect(rooms.pictureOf(room, "Dana", false, both)).toBe("mxc://a/dana");
        expect(rooms.pictureOf(room, "Someone", false, both)).toBeUndefined();
    });
    it("takes no other kind of address", async () => {
        const room = await testRoom(testClient(), [state("m.room.avatar", { url: "https://tracker.example/x" })]);
        expect(rooms.pictureOf(room, "Dana", true, [])).toBeUndefined();
    });
});

describe("what a chat allows", () => {
    it("follows the newest bridge, and only what is recorded under its key", async () => {
        const chat = await room([
            state("com.beeper.room_features", { reply: 2 }, "bridge"),
            state("m.bridge", { protocol: { id: "whatsapp" } }, "old"),
            state("com.beeper.room_features", { edit: 2 }, "old"),
            bridged(),
            state("com.beeper.room_features", { reaction: 2 }, "bridge"),
            state("m.bridge", {}, "gone"),
        ]);
        expect(rooms.capabilitiesOf(chat)).toEqual({ reply: false, react: true, edit: false, delete: false });
        const none = await room([state("com.beeper.room_features", { reply: 2 }, "bridge")]);
        expect(rooms.capabilitiesOf(none)).toMatchObject({ reply: false });
    });
});

describe("a chat between two people on Beeper", () => {
    it("goes to Beeper itself, with all that Matrix can do", async () => {
        const chat = await room(native());
        expect(rooms.placeOf(chat)).toEqual({ accountId: "beeper", login: null });
        expect(rooms.bridgesOf(chat)).toMatchObject([{ name: "Beeper", group: false, request: false }]);
        const can = rooms.capabilitiesOf(chat);
        expect(can).toMatchObject({ reply: true, thread: true, react: true, edit: true, delete: true, location: true });
        // Nothing would carry these out, or say that it did.
        expect([can.timers, can.group, can.deleteChat, can.requests]).toEqual([
            undefined,
            undefined,
            undefined,
            undefined,
        ]);
    });
    it("can be one the person started, have someone from another server in it, or be a group", async () => {
        const [, ...rest] = native();
        const mine = await room([state("m.room.create", {}, "", ME), ...rest]);
        expect(rooms.placeOf(mine)?.accountId).toBe("beeper");
        const group = await room([...native(), member(STRANGER, "Sam")]);
        expect(rooms.bridgesOf(group)).toMatchObject([{ networkId: "beeper", group: true }]);
    });
    it("counts people whose membership hasn't loaded, and those who haven't joined yet", async () => {
        const chat = await room(native());
        chat.setSummary({ "m.heroes": [PEER], "m.joined_member_count": 2, "m.invited_member_count": 1 });
        expect(rooms.bridgesOf(chat)[0]?.group).toBe(true);
    });
    it("is still one when a stranger claims a network for it", async () => {
        const claim = { bridgebot: STRANGER, protocol: { id: "whatsapp", displayname: "WhatsApp" } };
        const chat = await room([...native(), state("m.bridge", claim, "bridge", STRANGER)]);
        expect(rooms.placeOf(chat)?.accountId).toBe("beeper");
    });
    const left = (id: string) => state("m.room.member", { membership: "leave" }, id, id);
    const invited = state("m.room.member", { membership: "invite" }, FRIEND, ME);
    const powers = state("m.room.power_levels", { users: { [BOT]: 100 } }, "", PEER);
    it.each([
        ["was made by a bridge", [...native(), state("m.room.create", {}, "", BOT)]],
        ["had a bridge that has gone", [...native(), state("m.bridge", {}, "bridge")]],
        [
            "has a record without a network's id",
            [...native(), state("m.bridge", { protocol: { displayname: "X" } }, "b")],
        ],
        ["has features from a bridge", [...native(), state("com.beeper.room_features", { reply: 2 }, "bridge")]],
        ["has someone from a network in it", [...native(), member(FRIEND, "Dana")]],
        ["invited someone from a network", [...native(), invited]],
        ["had a bridge's bot in it", [...native(), left(BOT)]],
        ["gives a bridge's bot rights", [...native(), powers]],
        ["doesn't say who made it", native().slice(1)],
        ["is known by nothing", []],
    ])("is never taken for one if it %s", async (_, events) => {
        const chat = await room(events);
        expect(rooms.placeOf(chat)).toBeUndefined();
        expect(rooms.capabilitiesOf(chat)).toMatchObject({ reply: false, edit: false });
    });
    it("is never taken for one if only the summary names someone from a network", async () => {
        const [create] = native();
        const chat = await room([{ ...create, sender: ME }, member(ME, "Me")]);
        chat.setSummary({ "m.heroes": [FRIEND], "m.joined_member_count": 2, "m.invited_member_count": 0 });
        expect(rooms.placeOf(chat)).toBeUndefined();
    });
});

describe("the list of rooms", () => {
    it("tells chats from merged chats, and links only members that are still in", async () => {
        const client = testClient();
        const chat = await testRoom(client, [...people(), bridged()], "!a:s");
        const union = [
            state("m.room.create", { type: "com.beeper.union" }),
            state("m.space.child", { via: ["s"] }, "!a:s"),
            state("m.room.avatar", { url: "mxc://a/both" }),
        ];
        const merged = await testRoom(client, [...union, state("m.space.child", {}, "!gone:s")], "!m:s");
        expect([chat, merged].map((r) => rooms.isConversationRoom(r, ME))).toEqual([true, false]);
        expect(rooms.mergedChats(client)).toMatchObject([
            { id: "!m:s", name: "", picture: "mxc://a/both", chatIds: ["!a:s"] },
        ]);
        chat.updateMyMembership("leave");
        expect(rooms.isConversationRoom(chat, ME)).toBe(false);
    });
    it("shows the oldest merged chats up to the plan's limit, and one if the plan can't be read", async () => {
        const client = testClient();
        const make = (id: string, at: number) =>
            testRoom(client, [{ ...state("m.room.create", { type: "com.beeper.union" }), origin_server_ts: at }], id);
        await make("!new:s", 2);
        await make("!old:s", 1);
        const ids = () => rooms.mergedChats(client).map((m) => m.id);
        const plan = (limit: unknown) => {
            const content = { features: { "*": { "max-merge-chats": limit } } };
            client.store.storeAccountDataEvents([new sdk.MatrixEvent({ type: "com.beeper.feature_flags", content })]);
            return ids().length;
        };
        expect(ids()).toEqual(["!old:s"]);
        expect([1, 0, 2, -1, -5, 1.5, "many"].map(plan)).toEqual([1, 0, 2, 2, 1, 1, 1]);
    });
    it("groups chats only on the word of the person or Beeper's server", async () => {
        const client = testClient();
        const union = (sender: string) => state("m.room.create", { type: "com.beeper.union" }, "", sender);
        const child = (id: string, sender: string) => state("m.space.child", { via: ["s"] }, id, sender);
        await testRoom(client, [union(STRANGER), child("!a:s", STRANGER)], "!theirs:s");
        await testRoom(client, [union(ME), child("!a:s", ME), child("!b:s", STRANGER)], "!mine:s");
        expect(rooms.mergedChats(client).map((m) => [m.id, m.chatIds])).toEqual([["!mine:s", ["!a:s"]]]);
        expect(rooms.allMerged(client)).toHaveLength(1);
    });
    it("puts every member of a pinned merged chat at its place in Beeper's order", async () => {
        const client = testClient();
        const make = async (id: string, events: Json[] = []) => {
            const made = await testRoom(client, events, id);
            made.addTags(new sdk.MatrixEvent({ type: "m.tag", content: { tags: { "m.favourite": {} } } }));
        };
        await make("!solo:s");
        await make("!union:s", [
            state("m.room.create", { type: "com.beeper.union" }),
            state("m.space.child", { via: ["s"] }, "!a:s"),
            state("m.space.child", { via: ["s"] }, "!b:s"),
        ]);
        await testRoom(client, [], "!loose:s");
        const Inbox = ["!union:s", "!loose:s", "!solo:s"];
        client.store.storeAccountDataEvents([
            new sdk.MatrixEvent({ type: "com.beeper.favourites_order", content: { Inbox } }),
        ]);
        const order = new PinOrder().places(client);
        expect([order.get("!a:s"), order.get("!b:s"), order.get("!solo:s"), order.get("!loose:s")]).toEqual([
            0,
            0,
            1,
            undefined,
        ]);
    });
    it("takes a bridge's record only from Beeper's bridges or from the person", async () => {
        const claim = (sender: string) =>
            state("m.bridge", { bridgebot: sender, protocol: { id: "whatsapp" } }, sender, sender);
        const chat = await room([claim(BOT), claim(ME), claim(STRANGER), claim("@other:beeper.com")]);
        expect(
            rooms
                .bridgesOf(chat)
                .map((b) => b.bot ?? "")
                .sort(),
        ).toEqual([ME, BOT].sort());
    });
    it("knows which chats are muted", () => {
        const client = testClient();
        const only = { kind: "event_match", key: "room_id" };
        client.pushRules = {
            global: {
                room: [
                    { rule_id: "!quiet:s", enabled: true, default: false, actions: [] },
                    { rule_id: "!loud:s", enabled: true, default: false, actions: ["notify"] },
                    { rule_id: "!off:s", enabled: false, default: false, actions: [] },
                ],
                override: [
                    {
                        rule_id: "x",
                        enabled: true,
                        default: false,
                        actions: [],
                        conditions: [{ ...only, pattern: "!b:s" }],
                    },
                    { rule_id: "y", enabled: true, default: true, actions: [], conditions: [] },
                ],
            },
        } as never;
        expect([...rooms.mutedRooms(client)].sort()).toEqual(["!b:s", "!quiet:s"]);
    });
    it("lists the busiest network first", () => {
        const entry = (id: string) => ({
            chat: { route: { state: "clear", accountId: id } } as never,
            bridges: [{ certain: true, networkId: id, name: id, bot: BOT, group: false, request: false, places: [] }],
        });
        const { networks, accounts } = rooms.directory([entry("signal"), entry("whatsapp"), entry("whatsapp")]);
        expect(networks.map((n) => n.name)).toEqual(["WhatsApp", "Signal"]);
        expect(accounts[0]).toEqual({ id: "whatsapp", networkId: "whatsapp", label: "WhatsApp" });
    });
    it("tells accounts apart only when a network has several", () => {
        const entry = (id: string, networkId: string, login?: string) => ({
            chat: { id, route: { state: "clear", accountId: networkId } } as Chat,
            bridges: [
                {
                    certain: true,
                    networkId,
                    name: networkId,
                    group: false,
                    request: false,
                    places: [],
                    ...(login ? { login } : {}),
                },
            ],
        });
        const one = rooms.directory([entry("a", "whatsapp", "6550001"), entry("b", "whatsapp")]);
        expect(one.accounts.map((a) => a.id)).toEqual(["whatsapp"]);
        const list = [
            entry("a", "whatsapp", "15550100222"),
            entry("b", "whatsapp", "15550100111"),
            entry("shared", "whatsapp"),
            entry("c", "signal", "f00-ba7"),
            entry("d", "signal", "0a1-b2c"),
        ];
        const { chats, networks, accounts } = rooms.directory(list);
        expect(networks).toHaveLength(2);
        expect(accounts.map((a) => a.label)).toEqual([
            "+15550100111",
            "+15550100222",
            "shared",
            "account 1",
            "account 2",
        ]);
        const label = (id: string) => {
            const route = chats.find((c) => c.id === id)?.route;
            return accounts.find((a) => route?.state === "clear" && a.id === route.accountId)?.label;
        };
        expect(["a", "b", "shared", "c"].map(label)).toEqual(["+15550100222", "+15550100111", "shared", "account 2"]);
        // What sending checks stays as it was.
        expect(list[0]?.chat.route).toEqual({ state: "clear", accountId: "whatsapp" });
    });
});
