// @vitest-environment happy-dom
import * as sdk from "matrix-js-sdk";
import type { MatrixClient, Room } from "matrix-js-sdk";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Json } from "../beeper/formats.ts";
import { guardedFetch, newGuard } from "./guard.ts";
import { MatrixSource } from "./source.ts";
import { BOT, CHAT, FRIEND, member, people, raw, receive, state, testClient, testRoom, text } from "./testing.ts";

const NEW = "!new:beeper.local";
const OLD = "!old:beeper.local";
const bridge = (kind: "dm" | "group", login: string | undefined = "one") =>
    state(
        "m.bridge",
        {
            bridgebot: BOT,
            protocol: { id: "whatsapp", displayname: "WhatsApp" },
            channel: kind === "group" && login === "none" ? {} : { "fi.mau.receiver": login },
            "com.beeper.room_type.v2": kind,
        },
        "bridge",
    );
const EVE = "@whatsapp_2:beeper.local";
let group: Json[];
const usual = [...people(), member(EVE, "Eve"), bridge("group"), text(EVE, "hi all")];

let requests: { path: string; body: Json }[];
let client: MatrixClient;
let source: MatrixSource;
const paths = () => requests.map((r) => r.path.replace("/_matrix/client/v3", ""));
const draw = (room: Room) => client.emit(sdk.RoomEvent.Name, room);
const leaves = (reason?: string) =>
    state("m.room.member", { membership: "leave", ...(reason ? { reason } : {}) }, FRIEND, FRIEND);

beforeEach(() => {
    requests = [];
    group = usual;
    const guard = newGuard();
    const answer: typeof fetch = (input, init) => {
        const path = decodeURIComponent(new URL(input instanceof Request ? input.url : input).pathname);
        if (init?.method === "POST") requests.push({ path, body: JSON.parse((init.body as string) || "{}") as Json });
        const body = path.endsWith("/createRoom") ? { room_id: NEW } : { chunk: [] };
        return Promise.resolve(new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } }));
    };
    client = testClient(guardedFetch("https://matrix.example", guard, undefined, answer));
    source = new MatrixSource(undefined, () => undefined, guard);
});
afterEach(() => void vi.useRealTimers());

const open = async (...others: [string, Json[]][]) => {
    await testRoom(client, group);
    for (const [id, events] of others) await testRoom(client, events, id);
    source.attach(client);
    source.setChanges("on");
};
const asked = () => vi.waitFor(() => expect(paths()).toContain("/createRoom"));

it("invites the person to a new room, and is done once the bridge made it their chat", async () => {
    await open();
    const done = source.startChat(CHAT, FRIEND);
    await asked();
    expect(requests[0]?.body).toEqual({ preset: "trusted_private_chat", is_direct: true, invite: [FRIEND] });
    const room = await testRoom(client, people(), NEW);
    draw(room);
    await receive(room, [bridge("dm")]);
    draw(room);
    expect(await done).toBe(NEW);
    expect(paths()).toEqual(["/createRoom"]);
});

it("opens the chat there is already, and makes nothing", async () => {
    await open([OLD, [...people(), bridge("dm"), text(FRIEND, "hello")]]);
    expect(await source.startChat(CHAT, FRIEND)).toBe(OLD);
    expect(paths()).toEqual([]);
});

it("takes the room away again when the person can't be written to", async () => {
    await open();
    const failed = expect(source.startChat(CHAT, FRIEND)).rejects.toThrow("The network didn't start this chat");
    await asked();
    const room = await testRoom(client, [...people(), leaves()], NEW);
    draw(room);
    await failed;
    expect(paths()).toEqual(["/createRoom", `/rooms/${NEW}/leave`, `/rooms/${NEW}/forget`]);
});

it("opens the chat the bridge names, if it knew of one that wasn't found here", async () => {
    await open([OLD, [member("@me:beeper.com", "Me"), bridge("dm"), text(EVE, "hello")]]);
    const done = source.startChat(CHAT, FRIEND);
    await asked();
    const said = raw("m.room.message", FRIEND, { msgtype: "m.notice", body: `You already have a direct chat: ${OLD}` });
    const room = await testRoom(client, [...people(), said, leaves()], NEW);
    draw(room);
    expect(await done).toBe(OLD);
    expect(paths()).toContain(`/rooms/${NEW}/leave`);
});

it("goes on when the bridge swaps the person's address for another", async () => {
    await open();
    const done = source.startChat(CHAT, FRIEND);
    await asked();
    const swap = leaves("Direct chat redirected to another internal user ID");
    const room = await testRoom(client, [...people(), member(EVE, "Dana"), swap, bridge("dm")], NEW);
    draw(room);
    expect(await done).toBe(NEW);
});

it("gives up when nothing happens", async () => {
    await open();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const failed = expect(source.startChat(CHAT, FRIEND)).rejects.toThrow("in time");
    await asked();
    await vi.advanceTimersByTimeAsync(46_000);
    await failed;
    expect(paths()).toContain(`/rooms/${NEW}/leave`);
});

it("makes nothing when it can't tell which account to use, or who it is", async () => {
    await open([OLD, [member(EVE, "Eve"), member(BOT, "bot"), bridge("dm", "two"), text(EVE, "hello")]]);
    await expect(source.startChat(CHAT, FRIEND)).rejects.toThrow("more than one account");
    await expect(source.startChat(CHAT, "@gone:beeper.local")).rejects.toThrow("aren't in this chat");
    await expect(source.startChat(CHAT, BOT)).rejects.toThrow("aren't in this chat");
    expect(paths()).toEqual([]);
});

const other = (id: string, login: string): [string, Json[]] => [
    id,
    [member("@me:beeper.com", "Me"), member(EVE, "Eve"), member(BOT, "bot"), bridge("dm", login), text(EVE, "hello")],
];

it("never opens a chat that is on another account of theirs", async () => {
    await open([OLD, [...people(), bridge("dm", "two"), text(FRIEND, "hello")]]);
    await expect(source.startChat(CHAT, FRIEND)).rejects.toThrow("more than one account");
    expect(paths()).toEqual([]);
});

it("doesn't take a chat the bridge made on another account", async () => {
    await open();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const failed = expect(source.startChat(CHAT, FRIEND)).rejects.toThrow("in time");
    await asked();
    draw(await testRoom(client, [...people(), bridge("dm", "two")], NEW));
    await vi.advanceTimersByTimeAsync(46_000);
    await failed;
    expect(paths()).toContain(`/rooms/${NEW}/leave`);
});

it("copes with a group that doesn't name the account, as long as there is only one", async () => {
    group = [...people(), member(EVE, "Eve"), bridge("group", "none"), text(EVE, "hi all")];
    await open([OLD, [...people(), bridge("dm"), text(FRIEND, "hello")]]);
    expect(await source.startChat(CHAT, FRIEND)).toBe(OLD);
});

it("asks to use Beeper when such a group could be on either of two accounts", async () => {
    group = [...people(), member(EVE, "Eve"), bridge("group", "none"), text(EVE, "hi all")];
    await open(other("!a:beeper.local", "one"), other("!b:beeper.local", "two"));
    await expect(source.startChat(CHAT, FRIEND)).rejects.toThrow("more than one account");
    expect(paths()).toEqual([]);
});

it("makes the new chat encrypted when the group is, and nothing when that can't be told", async () => {
    const lock = state("m.room.encryption", { algorithm: "m.megolm.v1.aes-sha2" });
    group = [...group, lock];
    await open();
    void source.startChat(CHAT, FRIEND).catch(() => undefined);
    await asked();
    expect(requests[0]?.body).toMatchObject({ initial_state: [{ type: "m.room.encryption" }] });
});

it("makes nothing when the group's encryption is unclear", async () => {
    group = [...group, raw("m.room.encrypted", EVE, { algorithm: "m.megolm.v1.aes-sha2" })];
    await open();
    await expect(source.startChat(CHAT, FRIEND)).rejects.toThrow("doesn't say it is encrypted");
    expect(paths()).toEqual([]);
});

it("doesn't take a group with only the two of them left for their own chat", async () => {
    const left = state("m.bridge", { bridgebot: BOT, protocol: { id: "whatsapp" }, channel: {} }, "bridge");
    await open([OLD, [...people(), left, text(FRIEND, "hello")]]);
    expect(source.snapshot().chats.find((c) => c.id === OLD)?.group).toBe(true);
    void source.startChat(CHAT, FRIEND).catch(() => undefined);
    await asked();
    expect(paths()).toContain("/createRoom");
});
