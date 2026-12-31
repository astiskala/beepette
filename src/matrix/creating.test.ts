// @vitest-environment happy-dom
import * as sdk from "matrix-js-sdk";
import type { MatrixClient } from "matrix-js-sdk";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Json } from "../beeper/formats.ts";
import type { Starter } from "../source/source.ts";
import { guardedFetch, newGuard } from "./guard.ts";
import { MatrixSource } from "./source.ts";
import { BOT, CHAT, FRIEND, ME, member, people, state, testClient, testRoom, text } from "./testing.ts";

const NEW = "!new:beeper.local";
const OLD = "!old:beeper.local";
const EVE = "@whatsapp_2:beeper.local";
const MAREN = "@whatsapp_3:beeper.local";
const PREFIX = "/_matrix/client/unstable/com.beeper.bridge/";

/** The record of a bridge in a chat. Without a login, it is a group that several accounts could share. */
const bridge = (login?: string, kind = "dm", name = "whatsapp") =>
    state(
        "m.bridge",
        {
            bridgebot: BOT,
            protocol: { id: "whatsapp", displayname: "WhatsApp" },
            channel: login ? { "fi.mau.receiver": login } : {},
            "com.beeper.bridge_name": name,
            "com.beeper.room_type.v2": kind,
        },
        "bridge",
    );
const withEve = (login?: string, name?: string) => [
    member(ME, "Me"),
    member(EVE, "Eve"),
    member(BOT, "bot"),
    bridge(login, "dm", name),
    text(EVE, "hello"),
];
const group = (login?: string) => [...people(), member(EVE, "Eve"), bridge(login, "group"), text(EVE, "hi all")];

/** What the bridge answers: a body, a status with an error code, or nothing at all. */
type Answer = Json | [status: number, errcode: string] | "lost";
let answers: Record<string, Answer>;
let requests: { method: string; url: URL; body: unknown }[];
let client: MatrixClient;
let source: MatrixSource;

const asked = (what: string) => requests.filter((r) => decodeURIComponent(r.url.pathname).endsWith(`/v3/${what}`));

beforeEach(() => {
    requests = [];
    answers = {
        capabilities: {
            resolve_identifier: { create_dm: true, lookup_phone: true, contact_list: true, search: true },
            group_creation: {
                group: { name: { allowed: true, max_length: 10 }, participants: { allowed: true, min_length: 1 } },
            },
        },
        logins: { login_ids: ["one"] },
        contacts: { contacts: [] },
    };
    const guard = newGuard();
    const answer: typeof fetch = (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input);
        if (!url.pathname.startsWith(PREFIX)) return Promise.resolve(Response.json({ chunk: [] }));
        const body = init?.body ? (JSON.parse(init.body as string) as unknown) : undefined;
        requests.push({ method: init?.method ?? "GET", url, body });
        const said = answers[decodeURIComponent(url.pathname).split("/v3/")[1] ?? ""] ?? [404, "M_UNRECOGNIZED"];
        if (said === "lost") return Promise.reject(new TypeError("cut off"));
        return Promise.resolve(
            Array.isArray(said)
                ? Response.json({ errcode: said[0] ? said[1] : "", error: `secret ${FRIEND}` }, { status: said[0] })
                : Response.json(said),
        );
    };
    client = testClient(guardedFetch("https://matrix.example", guard, undefined, answer));
    source = new MatrixSource(undefined, () => undefined, guard);
});
afterEach(() => void vi.useRealTimers());

/** Shows these chats, and gives the accounts where new ones can be started. */
const open = async (...rooms: [string, Json[]][]): Promise<Starter[]> => {
    for (const [id, events] of rooms) await testRoom(client, events, id);
    source.attach(client);
    source.setChanges("on");
    return source.starters();
};
/** The only account, which must be there. */
const only = (starters: Starter[]): Starter => {
    const [starter, ...others] = starters;
    if (!starter || others.length) throw new Error(`${starters.length} accounts instead of one`);
    return starter;
};
/** Lets a new chat come with a sync. */
const arrive = async (events: Json[]) => client.emit(sdk.RoomEvent.Name, await testRoom(client, events, NEW));

it("lists contacts and the people in chats, with the chat there is with them", async () => {
    answers.contacts = {
        contacts: [
            {
                id: "3",
                name: "Maren",
                mxid: MAREN,
                identifiers: ["tel:+15550100"],
                avatar_url: "https://evil.example/x",
            },
            { id: "2", name: "Eve Contact", mxid: EVE, dm_room_mxid: OLD },
            { name: "No id" },
        ],
    };
    const starter = only(await open([CHAT, group("one")], [OLD, withEve("one")]));
    expect(await starter.people()).toEqual({
        complete: true,
        people: [
            expect.objectContaining({ id: FRIEND, name: "Dana Reyes" }),
            expect.objectContaining({ id: EVE, name: "Eve Contact", chatId: OLD }),
            { id: MAREN, name: "Maren", detail: "+15550100" },
        ],
    });
    expect(asked("contacts")[0]?.url.searchParams.get("login_id")).toBe("one");
    expect(asked("contacts")[0]?.url.searchParams.get("user_id")).toBe(ME);
});

it("leaves out people whose name isn't known, unless the contacts have it", async () => {
    answers.contacts = { contacts: [{ id: "3", name: "Maren", mxid: MAREN }] };
    const nameless = [
        ...group("one"),
        member(MAREN, MAREN),
        member("@whatsapp_4:beeper.local", "@whatsapp_4:beeper.local"),
    ];
    const { people: known } = await only(await open([CHAT, nameless])).people();
    expect(known.map((p) => p.name)).toEqual(["Dana Reyes", "Eve", "Maren"]);
});

it("still lists the people in chats when the contacts can't be read", async () => {
    answers.contacts = [500, "M_UNKNOWN"];
    const starter = only(await open([CHAT, group("one")]));
    const { people: found, complete } = await starter.people();
    expect([found.map((p) => p.id), complete]).toEqual([[FRIEND, EVE], false]);
});

it("offers nothing when the bridge doesn't answer, or before this browser is verified", async () => {
    answers.capabilities = [404, "M_UNRECOGNIZED"];
    expect(await open([CHAT, group("one")])).toEqual([]);
    requests = [];
    source.setChanges("unverified");
    expect(await source.starters()).toEqual([]);
    expect(requests).toEqual([]);
});

it("doesn't sign this browser out when a bridge doesn't know the session", async () => {
    const out = vi.fn();
    client.on(sdk.HttpApiEvent.SessionLoggedOut, out);
    answers.capabilities = [401, "M_UNKNOWN_TOKEN"];
    expect(await open([CHAT, group("one")])).toEqual([]);
    expect(asked("capabilities")).toHaveLength(1);
    expect(out).not.toHaveBeenCalled();
});

it("asks the bridge which login it is when no chat names one, and gives up if there are several", async () => {
    const starter = only(await open([CHAT, group()]));
    await starter.people();
    expect(asked("contacts")[0]?.url.searchParams.get("login_id")).toBe("one");
    answers.logins = { login_ids: ["one", "two"] };
    expect(await source.starters()).toEqual([]);
});

it("keeps two accounts apart, and leaves out one that isn't certain", async () => {
    const starters = await open([CHAT, group()], [OLD, withEve("one")], ["!two:beeper.local", withEve("two")]);
    expect(starters.map((s) => s.accountId)).toEqual(["whatsapp/one", "whatsapp/two"]);
    for (const s of starters) await s.people();
    expect(asked("contacts").map((r) => r.url.searchParams.get("login_id"))).toEqual(["one", "two"]);
    expect(asked("capabilities")).toHaveLength(1);
});

it("leaves out an account whose chats name different bridges", async () => {
    expect(await open([CHAT, group("one")], [OLD, withEve("one", "whatsapp2")])).toEqual([]);
    expect(requests).toEqual([]);
});

it("looks up exactly what was typed, and says nothing of what the bridge said", async () => {
    const starter = only(await open([CHAT, group("one")]));
    answers["resolve_identifier/+15550100"] = { id: "3", name: "", mxid: MAREN, identifiers: ["tel:+15550100"] };
    expect(await starter.find("+1 555-0100")).toEqual([{ id: MAREN, name: "+15550100" }]);
    answers["resolve_identifier/+15550100"] = [404, "M_NOT_FOUND"];
    expect(await starter.find("+15550100")).toEqual([]);
    answers["resolve_identifier/+15550100"] = [500, "M_UNKNOWN"];
    await expect(starter.find("+15550100")).rejects.toThrow(/^(?!.*secret)/);
    answers.search_users = { results: [{ id: "3", name: "Maren", mxid: MAREN }] };
    expect(await starter.find("mar")).toEqual([{ id: MAREN, name: "Maren" }]);
    expect(asked("search_users").map((r) => r.body)).toEqual([{ query: "mar" }]);
});

it("opens the chat there is with someone, and asks for nothing", async () => {
    const starter = only(await open([CHAT, group("one")], [OLD, withEve("one")]));
    expect(await starter.start({ id: EVE, name: "Eve" })).toBe(OLD);
    expect(requests.filter((r) => r.method !== "GET")).toEqual([]);
});

it("starts a chat on its own login, and is done once it shows", async () => {
    const starter = only(await open([CHAT, group("one")]));
    answers[`create_dm/${FRIEND}`] = { dm_room_mxid: NEW };
    const done = starter.start({ id: FRIEND, name: "Dana" });
    await vi.waitFor(() => expect(asked(`create_dm/${FRIEND}`)).toHaveLength(1));
    await arrive([...people(), bridge("one")]);
    expect(await done).toBe(NEW);
    expect(asked(`create_dm/${FRIEND}`)[0]?.url.searchParams.get("login_id")).toBe("one");
});

it("doesn't open a new chat that turns out to be on another account", async () => {
    const starter = only(await open([CHAT, group("one")]));
    answers[`create_dm/${FRIEND}`] = { dm_room_mxid: NEW };
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const failed = expect(starter.start({ id: FRIEND, name: "Dana" })).rejects.toThrow("isn't here yet");
    await vi.waitFor(() => expect(asked(`create_dm/${FRIEND}`)).toHaveLength(1));
    await arrive([...people(), bridge("two")]);
    await vi.advanceTimersByTimeAsync(46_000);
    await failed;
});

const both = [
    { id: FRIEND, name: "Dana" },
    { id: EVE, name: "Eve" },
];

it("makes a group once, opens it, and names who was left out", async () => {
    const starter = only(await open([CHAT, group("one")]));
    answers["create_group/group"] = { mxid: NEW, failed_participants: { 2: { user_mxid: EVE, reason: "private" } } };
    const made = starter.create("  Trip ", both);
    await vi.waitFor(() => expect(asked("create_group/group")).toHaveLength(1));
    await arrive([...people(), bridge("one", "group")]);
    expect(await made).toEqual({ kind: "made", chatId: NEW, shown: true, missing: ["Eve"] });
    expect(asked("create_group/group").map((r) => r.body)).toEqual([
        { participants: [FRIEND, EVE], name: { name: "Trip" } },
    ]);
});

it("says that a group was made even when it doesn't show in time", async () => {
    const starter = only(await open([CHAT, group("one")]));
    answers["create_group/group"] = { mxid: NEW };
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const made = starter.create("", both);
    await vi.waitFor(() => expect(asked("create_group/group")).toHaveLength(1));
    await vi.advanceTimersByTimeAsync(46_000);
    expect(await made).toEqual({ kind: "made", chatId: NEW, shown: false, missing: [] });
    expect(asked("create_group/group")[0]?.body).toEqual({ participants: [FRIEND, EVE] });
});

it("tells a refusal from an answer that was lost, and never asks twice by itself", async () => {
    const starter = only(await open([CHAT, group("one")]));
    const reasons: [Answer, unknown][] = [
        [[400, "FI.MAU.GMESSAGES.RCS_REQUIRES_NAME"], { kind: "refused", reason: "Give the group a name." }],
        [[403, "M_FORBIDDEN"], { kind: "refused", reason: "The network didn't allow it." }],
        [[429, "M_LIMIT_EXCEEDED"], { kind: "refused", reason: expect.stringContaining("wait") as string }],
        [[500, "M_UNKNOWN"], { kind: "unknown" }],
        [[504, "M_UNKNOWN"], { kind: "unknown" }],
        ["lost", { kind: "unknown" }],
        [{}, { kind: "unknown" }],
    ];
    for (const [said, outcome] of reasons) {
        requests = [];
        answers["create_group/group"] = said;
        expect(await starter.create("Trip", both)).toEqual(outcome);
        expect(asked("create_group/group")).toHaveLength(1);
    }
});

it("asks for no group that breaks the network's rules, or after the account changed", async () => {
    const starter = only(await open([CHAT, group("one")]));
    expect(await starter.create("Much too long", both)).toEqual({ kind: "refused", reason: "This name is too long." });
    expect(await starter.create("Trip", [])).toEqual({ kind: "refused", reason: "Choose at least 1 person." });
    source.setChanges("unverified");
    expect(await starter.create("Trip", both)).toMatchObject({ kind: "refused" });
    expect(asked("create_group/group")).toEqual([]);
});
