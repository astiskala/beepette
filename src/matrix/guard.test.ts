// @vitest-environment happy-dom

import { expect, it, vi } from "vitest";
import { allowing, bridgeAddress, decide, guardedFetch, newGuard, settingOf, type GuardState } from "./guard.ts";

const off = newGuard();
const ok = (method: string, path: string, state = off) => decide(method, `/_matrix/client/v3${path}`, state).allow;

it("allows reading, signing in and this browser's own keys", () => {
    for (const [m, p] of [
        ["GET", "/sync"],
        ["POST", "/login"],
        ["POST", "/logout"],
        ["POST", "/keys/upload"],
        ["POST", "/keys/query"],
        ["PUT", "/sendToDevice/m.room_key_request/1"],
        ["PUT", "/sendToDevice/m.room_key.withheld/1"],
    ] as const) {
        expect([p, ok(m, p)]).toEqual([p, true]);
    }
});
it("refuses everything that would change the account until changes are on", () => {
    for (const [m, p] of [
        ["PUT", "/rooms/!a/send/m.room.message/1"],
        ["PUT", "/rooms/!a/redact/$b/1"],
        ["POST", "/rooms/!a/receipt/m.read/$b"],
        ["POST", "/rooms/!a/read_markers"],
        ["PUT", "/user/@a/account_data/m.x"],
        ["PUT", "/user/@a/rooms/!a/tags/m.favourite"],
        ["PUT", "/room_keys/keys"],
        ["POST", "/room_keys/version"],
        ["POST", "/keys/device_signing/upload"],
        ["POST", "/pushers/set"],
        ["POST", "/logout/all"],
        ["DELETE", "/devices/x"],
        ["PUT", "/sendToDevice/m.room_key/1"],
    ] as const) {
        expect([p, ok(m, p)]).toEqual([p, false]);
    }
});
it("with changes on, allows only the listed ones", () => {
    const on = { ...newGuard(), changes: true };
    const inbox = "/_matrix/client/unstable/com.beeper.inbox/user/@a/rooms/!a/inbox_state";
    expect([decide("PUT", inbox, off).allow, decide("PUT", inbox, on).allow]).toEqual([false, true]);
    for (const [m, p, allowed] of [
        ["PUT", "/user/@a/rooms/!a/tags/m.favourite", true],
        ["DELETE", "/user/@a/rooms/!a/tags/m.lowpriority", true],
        ["PUT", "/user/@a/rooms/!a/account_data/com.beeper.inbox.done", true],
        ["PUT", "/user/@a/rooms/!a/account_data/com.beeper.mute", true],
        ["PUT", "/user/@a/account_data/com.beeper.mute", false],
        ["PUT", "/user/@a/account_data/com.beeper.favourites_order", true],
        ["PUT", "/user/@a/rooms/!a/account_data/com.beeper.favourites_order", false],
        ["PUT", "/pushrules/global/room/!a", true],
        ["DELETE", "/pushrules/global/room/!a", true],
        ["PUT", "/pushrules/global/override/.m.rule.master/enabled", false],
        ["PUT", "/pushrules/global/room/!a/actions", false],
        ["DELETE", "/pushrules/global/override/x", false],
        ["PUT", "/room_keys/keys", true],
        ["PUT", "/user/@a/rooms/!a/tags/u.other", false],
        ["PUT", "/user/@a/account_data/m.push_rules", false],
        ["DELETE", "/room_keys/keys", false],
        ["POST", "/room_keys/version", false],
        ["PUT", "/rooms/!a/redact/$b/1", false],
        ["PUT", "/rooms/!a/state/m.room.name/", false],
        ["POST", "/rooms/!a/leave", false],
        ["POST", "/keys/device_signing/upload", false],
    ] as const) {
        expect([m, p, ok(m, p, on)]).toEqual([m, p, allowed]);
    }
});
it("lets a message leave only for the chat it was written for, and notes that it left", async () => {
    const state = { ...newGuard(), changes: true };
    state.sending.set("t1", { chatId: "!a:x", type: "m.room.encrypted", left: false, stop: () => undefined });
    const put = (chat: string, type: string, id: string) =>
        ok("PUT", `/rooms/${encodeURIComponent(chat)}/send/${type}/${id}`, state);
    expect([
        put("!a:x", "m.room.encrypted", "t1"),
        put("!b:x", "m.room.encrypted", "t1"),
        put("!a:x", "m.room.message", "t1"),
        put("!a:x", "m.room.encrypted", "t2"),
    ]).toEqual([true, false, false, false]);
    const f = guardedFetch("https://hs.example", state, undefined, () => Promise.reject(new TypeError("offline")));
    await expect(
        f("https://hs.example/_matrix/client/v3/rooms/!a%3Ax/send/m.room.encrypted/t1", { method: "PUT" }),
    ).rejects.toThrow();
    expect(state.sending.get("t1")?.left).toBe(true);
});
it("stops a message that would leave while the browser is offline, so nobody has to wonder about it", async () => {
    const state = { ...newGuard(), changes: true };
    const entry = { chatId: "!a:x", type: "m.room.message" as const, left: false, stop: () => undefined };
    state.sending.set("t1", entry);
    const inner = vi.fn(() => Promise.resolve(new Response("{}")));
    const send = () =>
        guardedFetch(
            "https://m.x",
            state,
            undefined,
            inner,
        )("https://m.x/_matrix/client/v3/rooms/!a:x/send/m.room.message/t1", { method: "PUT" });
    vi.stubGlobal("navigator", { onLine: false });
    await expect(send()).rejects.toThrow("offline");
    expect([entry.left, inner.mock.calls.length]).toEqual([false, 0]);
    vi.stubGlobal("navigator", { onLine: true });
    await send();
    expect([entry.left, inner.mock.calls.length]).toEqual([true, 1]);
    vi.unstubAllGlobals();
});
it("allows a signature only while verifying", () => {
    expect([
        ok("POST", "/keys/signatures/upload"),
        ok("POST", "/keys/signatures/upload", { ...off, signature: true }),
    ]).toEqual([false, true]);
});
it.each(["request", "start", "accept", "key", "mac", "done", "cancel"])(
    "allows the emoji %s event only to this account during verification",
    (step) => {
        const path = `/_matrix/client/v3/sendToDevice/m.key.verification.${step}/1`;
        const own = { "@me:example.test": { DEV: {} } };
        const body = JSON.stringify({ messages: own });
        const active = { ...off, emojiUser: "@me:example.test" };
        expect(decide("PUT", path, active, body).allow).toBe(true);
        expect(decide("PUT", path, off, body).allow).toBe(false);
        expect(decide("PUT", path, { ...off, changes: true }, body).allow).toBe(false);
        expect(
            decide("PUT", path, active, JSON.stringify({ messages: { ...own, "@other:example.test": {} } })).allow,
        ).toBe(false);
        expect(decide("PUT", path.replace(`${step}/1`, "ready/1"), active, body).allow).toBe(false);
    },
);
it("reports which emoji verification the server has this browser's word for, and only once it does", async () => {
    const emojiDone = vi.fn();
    const state = { ...newGuard(), emojiUser: "@me:hs.example", emojiDone };
    const answers = [500, 200];
    const f = guardedFetch("https://hs.example", state, undefined, () =>
        Promise.resolve(new Response("{}", { status: answers.shift() ?? 200 })),
    );
    const tell = (step: string) =>
        f(`https://hs.example/_matrix/client/v3/sendToDevice/m.key.verification.${step}/1`, {
            method: "PUT",
            body: JSON.stringify({ messages: { "@me:hs.example": { DEV: { transaction_id: "T" } } } }),
        });
    await tell("done");
    await tell("mac");
    expect(emojiDone).not.toHaveBeenCalled();
    await tell("done");
    expect(emojiDone.mock.calls).toEqual([["T"]]);
});
it("never contacts another server, and lets the first sync outlast the library's limit but not the session", async () => {
    const calls: RequestInit[] = [];
    const state = newGuard();
    const f = guardedFetch("https://hs.example", state, undefined, (_u, i) => {
        calls.push(i ?? {});
        return Promise.resolve(new Response("{}"));
    });
    expect((await f("https://other.example/_matrix/client/v3/sync")).status).toBe(403);
    const library = new AbortController();
    const { signal } = library;
    await f("https://hs.example/_matrix/client/v3/sync", { signal });
    await f("https://hs.example/_matrix/client/v3/sync?since=1", { signal });
    await f("https://hs.example/_matrix/client/v3/keys/upload", { method: "POST" });
    await f("https://hs.example/_matrix/client/v3/logout", { method: "POST" });
    const cut = () => calls.map((c) => !!c.signal?.aborted);
    library.abort();
    expect(cut()).toEqual([false, true, false, false]);
    state.ended.abort();
    // Everything under way stops, except telling the server that this device signs out.
    expect(cut()).toEqual([true, true, true, false]);
    expect((await f("https://hs.example/_matrix/client/v3/logout", { method: "POST" })).ok).toBe(true);
    await expect(f("https://hs.example/_matrix/client/v3/sync?since=1")).rejects.toThrow();
});
it("uploads only what a message is sending now, after a last check", () => {
    const [mine, other] = [new ArrayBuffer(1), new ArrayBuffer(1)];
    const last: { reason?: string } = {};
    const on = { ...newGuard(), changes: true, uploading: new Map([[mine, () => last.reason]]) };
    const may = (body?: unknown) => decide("POST", "/_matrix/media/v3/upload", on, body).allow;
    expect([may(mine), may(other), may()]).toEqual([true, false, false]);
    last.reason = "This chat became encrypted.";
    expect(may(mine)).toBe(false);
});
it("uploads files, and deletes only what the person is deleting now, once changes are on", () => {
    const on = { ...newGuard(), changes: true, removing: new Map([["$b", () => undefined]]) };
    const body = new ArrayBuffer(1);
    on.uploading.set(body, () => undefined);
    const upload = (state = off) => decide("POST", "/_matrix/media/v3/upload", state, body).allow;
    expect([upload(), upload(on), decide("PUT", "/_matrix/media/v3/upload/hs/x", on).allow]).toEqual([
        false,
        true,
        false,
    ]);
    expect([
        ok("PUT", "/rooms/!a/redact/%24b/1", on),
        ok("PUT", "/rooms/!a/redact/%24c/1", on),
        ok("PUT", "/rooms/!a/redact/%24b/1", { ...on, changes: false }),
    ]).toEqual([true, false, false]);
});
it("only follows redirects for media downloads, without cookies or caching", async () => {
    const calls: RequestInit[] = [];
    const f = guardedFetch("https://hs.example", off, undefined, (_url, options) => {
        calls.push(options ?? {});
        return Promise.resolve(new Response("{}"));
    });
    await f("https://hs.example/_matrix/client/v1/media/download/hs/photo");
    await f("https://hs.example/_matrix/client/v1/media/download/hs/photo/extra");
    await f("https://hs.example/_matrix/client/v3/sync?since=1");
    expect((await f("https://storage.example/photo")).status).toBe(403);
    expect(calls.map((c) => ({ ...c, signal: undefined }))).toEqual([
        { redirect: "follow", credentials: "omit", cache: "no-store" },
        { redirect: "error" },
        { redirect: "error" },
    ]);
});
it("lets a poll and a vote through only while they are being sent", () => {
    const state = { ...newGuard(), changes: true };
    const poll = "org.matrix.msc3381.poll.start";
    const vote = "org.matrix.msc3381.poll.response";
    state.sending.set("p1", { chatId: "!a", type: poll, left: false, stop: () => undefined });
    state.sending.set("v1", { chatId: "!a", type: vote, left: false, stop: () => undefined });
    expect(
        [`!a/send/${poll}/p1`, `!a/send/${vote}/v1`, `!a/send/${poll}/v1`, `!b/send/${poll}/p1`].map((p) =>
            ok("PUT", `/rooms/${p}`, state),
        ),
    ).toEqual([true, true, false, false]);
});

it("sends a reaction only if it was announced", () => {
    const state = { ...newGuard(), changes: true };
    state.sending.set("r1", { chatId: "!a", type: "m.reaction", left: false, stop: () => undefined });
    expect(
        ["m.reaction/r1", "m.reaction/r2", "m.room.message/r1"].map((p) => ok("PUT", `/rooms/!a/send/${p}`, state)),
    ).toEqual([true, false, false]);
});

it("changes a merged chat only in the way the person asked for, once changes are on", () => {
    const steps = new Set(["create", "child !m:x !a:x", "leave !m:x", "forget !m:x"]);
    const on = { ...newGuard(), changes: true, merging: steps };
    const requests = [
        ["POST", "/createRoom"],
        ["PUT", "/rooms/!m%3Ax/state/m.space.child/!a%3Ax"],
        ["POST", "/rooms/!m%3Ax/leave"],
        ["POST", "/rooms/!m%3Ax/forget"],
    ] as const;
    const room = JSON.stringify({ preset: "private_chat", visibility: "private" });
    const all = (state: GuardState) => requests.map(([m, p]) => decide(m, `/_matrix/client/v3${p}`, state, room).allow);
    expect(all(on)).toEqual([true, true, true, true]);
    expect(all({ ...on, changes: false })).toEqual([false, false, false, false]);
    expect(all({ ...on, merging: new Set() })).toEqual([false, false, false, false]);
    for (const [m, p] of [
        ["PUT", "/rooms/!m%3Ax/state/m.space.child/!b%3Ax"],
        ["PUT", "/rooms/!a%3Ax/state/m.space.child/!a%3Ax"],
        ["PUT", "/rooms/!m%3Ax/state/m.room.name/!a%3Ax"],
        ["POST", "/rooms/!a%3Ax/leave"],
        ["POST", "/rooms/!a%3Ax/forget"],
        ["POST", "/rooms/!m%3Ax/invite"],
    ] as const) {
        expect([p, ok(m, p, on)]).toEqual([p, false]);
    }
});

it("changes a chat's timer only while the person asks for it, and only that", () => {
    const state = { ...newGuard(), changes: true };
    const path = "/rooms/!a:x/state/com.beeper.disappearing_timer/";
    expect(ok("PUT", path, state)).toBe(false);
    const reasons: string[] = [];
    state.setting.set(settingOf("!a:x", "com.beeper.disappearing_timer"), () => reasons[0]);
    expect(ok("PUT", path, state)).toBe(true);
    expect(ok("PUT", "/rooms/!b:x/state/com.beeper.disappearing_timer/", state)).toBe(false);
    expect(ok("PUT", "/rooms/!a:x/state/m.room.power_levels/", state)).toBe(false);
    expect(ok("PUT", path, { ...state, changes: false })).toBe(false);
    reasons.push("Not any more");
    expect(ok("PUT", path, state)).toBe(false);
});

it("changes who is in a group only for the person and the group it was asked for", () => {
    const state = { ...newGuard(), changes: true };
    state.setting.set(settingOf("!a:x", "m.room.member", "@dana:x"), () => undefined);
    const path = (chat: string, person: string) => `/rooms/${chat}/state/m.room.member/${encodeURIComponent(person)}`;
    expect(ok("PUT", path("!a:x", "@dana:x"), state)).toBe(true);
    expect(ok("PUT", path("!a:x", "@erin:x"), state)).toBe(false);
    expect(ok("PUT", path("!b:x", "@dana:x"), state)).toBe(false);
    expect(ok("PUT", "/rooms/!a:x/state/m.room.name/", state)).toBe(false);
    expect(ok("PUT", "/rooms/!a:x/state/m.room.member/", state)).toBe(false);
    expect(ok("POST", "/rooms/!a:x/kick", state)).toBe(false);
});

it("tells others that the person is typing only in the chat it was asked for", () => {
    const state = { ...newGuard(), changes: true };
    const path = "/rooms/!a:x/typing/@me:x";
    expect(ok("PUT", path, state)).toBe(false);
    const reasons: string[] = [];
    state.typing.set("!a:x", () => reasons[0]);
    expect(ok("PUT", path, state)).toBe(true);
    expect(ok("PUT", "/rooms/!b:x/typing/@me:x", state)).toBe(false);
    expect(ok("PUT", path, { ...state, changes: false })).toBe(false);
    reasons.push("Not any more");
    expect(ok("PUT", path, state)).toBe(false);
});

it("makes a room for a merged chat only if it is private and invites nobody", () => {
    const state = { ...newGuard(), changes: true };
    state.merging.add("create");
    const make = (body: object) => decide("POST", "/_matrix/client/v3/createRoom", state, JSON.stringify(body)).allow;
    const plain = { preset: "private_chat", visibility: "private", creation_content: {}, initial_state: [] };
    expect(make(plain)).toBe(true);
    expect(make({ ...plain, invite: ["@eve:x"] })).toBe(false);
    expect(make({ ...plain, preset: "public_chat" })).toBe(false);
    expect(make({ ...plain, visibility: "public" })).toBe(false);
});
it("never lets the same announced message leave twice", async () => {
    const state = { ...newGuard(), changes: true };
    state.sending.set("t1", { chatId: "!a:x", type: "m.room.message", left: false, stop: () => undefined });
    const inner = vi.fn(() => Promise.resolve(new Response("{}")));
    const send = () =>
        guardedFetch(
            "https://m.x",
            state,
            undefined,
            inner,
        )("https://m.x/_matrix/client/v3/rooms/!a:x/send/m.room.message/t1", { method: "PUT" });
    await send();
    expect([(await send()).status, inner.mock.calls.length]).toEqual([403, 1]);
});
it("withdraws a permission when its request is over, but not one given for the same thing since", async () => {
    const now = new Map<string, number>();
    let end: () => void = () => undefined;
    const first = allowing(now, "a", 1, () => new Promise<void>((r) => (end = r)));
    const second = allowing(now, "a", 2, async () => {
        end();
        await first;
        expect(now.get("a")).toBe(2);
        throw new Error("lost");
    });
    await expect(second).rejects.toThrow("lost");
    expect(now.size).toBe(0);
});

it("starts a chat only with the person who was asked for, in a room that does nothing else", () => {
    const state = { ...newGuard(), changes: true };
    state.starting.set("@dana:x", () => undefined);
    const make = (body: object, s = state) =>
        decide("POST", "/_matrix/client/v3/createRoom", s, JSON.stringify(body)).allow;
    const plain = { preset: "trusted_private_chat", is_direct: true, invite: ["@dana:x"] };
    expect(make(plain)).toBe(true);
    expect(make({ ...plain, invite: ["@eve:x"] })).toBe(false);
    expect(make({ ...plain, invite: ["@dana:x", "@eve:x"] })).toBe(false);
    expect(make({ ...plain, creation_content: { type: "com.beeper.union" } })).toBe(false);
    const locked = { type: "m.room.encryption", state_key: "", content: { algorithm: "m.megolm.v1.aes-sha2" } };
    expect(make({ ...plain, initial_state: [locked] })).toBe(true);
    expect(make({ ...plain, initial_state: [locked, { ...locked, type: "m.room.name" }] })).toBe(false);
    expect(make({ ...plain, preset: "public_chat" })).toBe(false);
    expect(make({ preset: "private_chat" })).toBe(false);
    expect(make(plain, { ...state, changes: false })).toBe(false);
    state.starting.set("@dana:x", () => "They left.");
    expect(make(plain)).toBe(false);
});

const BRIDGE = "/_matrix/client/unstable/com.beeper.bridge/whatsapp/_matrix/provision/v3";
/** Tries a request to a bridge, with the call that was announced for it if there is one. */
const asking = (method: string, path: string, state = off, body?: string, query = "?login_id=one") =>
    decide(method, path, state, body, query).allow;

it("reads only what new chats need from a bridge", () => {
    for (const path of ["capabilities", "logins", "contacts", "resolve_identifier/%2B15550100"]) {
        expect([path, asking("GET", `${BRIDGE}/${path}`)]).toEqual([path, true]);
    }
    for (const path of ["login/flows", "whoami", "contacts/x", "resolve_identifier/", "logout/one", ""]) {
        expect([path, asking("GET", `${BRIDGE}/${path}`)]).toEqual([path, false]);
    }
    expect(asking("GET", "/_matrix/client/unstable/com.beeper.bridge/whatsapp/other")).toBe(false);
});
it("lets a bridge be asked once, for exactly what was announced", () => {
    const path = `${BRIDGE}/create_group/group`;
    let reason: string | undefined;
    const call = { path, query: "?login_id=one", body: "{}", stop: () => reason };
    const on = { ...newGuard(), changes: true };
    expect(asking("POST", path, on, "{}")).toBe(false);
    on.bridging.add(call);
    expect(asking("POST", path, { ...on, changes: false }, "{}")).toBe(false);
    expect(asking("POST", path, on, '{"name":"x"}')).toBe(false);
    expect(asking("POST", path, on, "{}", "?login_id=two")).toBe(false);
    expect(asking("POST", `${BRIDGE}/create_dm/x`, on, "{}")).toBe(false);
    expect(asking("PUT", path, on, "{}")).toBe(false);
    reason = "This account changed.";
    expect(asking("POST", path, on, "{}")).toBe(false);
    reason = undefined;
    expect(asking("POST", path, on, "{}")).toBe(true);
    expect(asking("POST", path, on, "{}")).toBe(false);
});
it("never asks a bridge for anything else, even when it was announced", () => {
    const on = { ...newGuard(), changes: true };
    for (const what of ["logout/one", "login/start/qr", "create_group/channel", "create_dm/a/b"]) {
        const path = `${BRIDGE}/${what}`;
        on.bridging.add({ path, query: "?login_id=one", body: undefined, stop: () => undefined });
        expect([what, asking("POST", path, on)]).toEqual([what, false]);
    }
});
it("gives no address for a bridge whose name could lead elsewhere", () => {
    expect(bridgeAddress("whatsapp")).toBe(BRIDGE);
    for (const name of ["", "..", "a/b", "a%2Fb", "a?b", "a#b", "A b"]) expect(bridgeAddress(name)).toBeUndefined();
});
