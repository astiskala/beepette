import { initAsync } from "@matrix-org/matrix-sdk-crypto-wasm";
import * as sdk from "matrix-js-sdk";
import type { MatrixClient } from "matrix-js-sdk";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Json } from "../beeper/formats.ts";
import type { Queued } from "../domain/outbox.ts";
import type { Rich } from "../domain/types.ts";
import { guardedFetch, newGuard, type GuardState } from "./guard.ts";
import { bridged, CHAT, FRIEND, people, raw, state, testClient, testRoom, text } from "./testing.ts";
import { deliver, organise, react, redact, refusal, vote } from "./writer.ts";

const PLAIN = "the plain contents";
const file = { kind: "file", name: "secret-name.txt", mime: "text/plain", bytes: PLAIN.length } as const;
const item = (more: Partial<Queued> = {}): Queued => ({
    id: "txn1",
    chatId: CHAT,
    accountId: "whatsapp",
    text: "hello",
    at: 1,
    state: "sending",
    ...more,
});
const locked = state("m.room.encryption", { algorithm: "m.megolm.v1.aes-sha2" });

interface Request {
    method: string;
    path: string;
    body: unknown;
}

let requests: Request[];
let answers: Record<string, () => Response | Promise<Response>>;
let client: MatrixClient;
let guard: GuardState;

const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const bodyOf = (body: unknown): unknown => (typeof body === "string" ? (JSON.parse(body) as unknown) : body);
const go = () => undefined;
const io = (file: (id: string) => Promise<ArrayBuffer | undefined>, keep = () => Promise.resolve()) => ({
    file,
    stop: go,
    keep,
});
const contents = () => Promise.resolve(new TextEncoder().encode(PLAIN).buffer);
const sent = (kind: string) => requests.filter((r) => r.path.includes(kind));
/** What the encryption library remembers, whatever the server says about the chat now. */
const remembers = (encrypted: boolean) =>
    Object.assign(client, { getCrypto: () => ({ isEncryptionEnabledInRoom: () => Promise.resolve(encrypted) }) });

beforeAll(() => initAsync());
beforeEach(() => {
    requests = [];
    guard = newGuard();
    answers = {
        "/media/config": () => json({ "m.upload.size": 1000 }),
        "/upload": () => json({ content_uri: "mxc://beeper.local/file" }),
        "/send/": () => json({ event_id: "$sent" }),
        "/redact/": () => json({ event_id: "$gone" }),
    };
    client = testClient((input, init) => {
        const { pathname } = new URL(input instanceof Request ? input.url : input);
        const path = decodeURIComponent(pathname);
        requests.push({ method: init?.method ?? "GET", path, body: bodyOf(init?.body) });
        // The real guard notes this as the request leaves.
        for (const [id, entry] of guard.sending) if (path.endsWith(id)) entry.left = true;
        const answer = Object.entries(answers).find(([part]) => path.includes(part))?.[1];
        return Promise.resolve(answer?.() ?? json({}));
    });
    remembers(false);
});

describe("sending a file", () => {
    const send = () => deliver(client, guard, item({ file }), io(contents));
    const uploaded = () => {
        const body = sent("/upload")[0]?.body;
        return body instanceof Uint8Array || body instanceof ArrayBuffer ? new TextDecoder().decode(body) : body;
    };

    it("locks it in an encrypted chat", async () => {
        await testRoom(client, [...people(), bridged(), locked]);
        await send();
        expect(sent("/upload")).toHaveLength(1);
        expect(uploaded()).not.toContain(PLAIN);
    });
    it("locks it when only the encryption library remembers that the chat is encrypted", async () => {
        await testRoom(client, [...people(), bridged()]);
        remembers(true);
        await send();
        expect(sent("/upload")).toHaveLength(1);
        expect(uploaded()).not.toContain(PLAIN);
    });
    it("sends nothing when the chat holds encrypted messages but doesn't say it is encrypted", async () => {
        await testRoom(client, [...people(), bridged(), raw("m.room.encrypted", FRIEND, { ciphertext: "x" })]);
        const outcome = await send();
        expect(outcome).toMatchObject({ kind: "rejected", reason: expect.stringContaining("encrypted") as string });
        expect(requests).toEqual([]);
    });
    it("sends it as it is in a chat that was never encrypted", async () => {
        await testRoom(client, [...people(), bridged(), text(FRIEND, "hi")]);
        expect(await send()).toEqual({ kind: "accepted" });
        expect(uploaded()).toBe(PLAIN);
        expect(sent("/send/")[0]?.body).toMatchObject({ msgtype: "m.file", url: "mxc://beeper.local/file" });
    });
    it("uploads only once, however often it is tried", async () => {
        await testRoom(client, [...people(), bridged()]);
        const queued = item({ file });
        answers["/send/"] = () => json({ errcode: "M_FORBIDDEN" }, 403);
        expect((await deliver(client, guard, queued, io(contents))).kind).toBe("rejected");
        answers["/send/"] = () => json({ event_id: "$sent" });
        expect((await deliver(client, guard, queued, io(contents))).kind).toBe("accepted");
        expect(sent("/upload")).toHaveLength(1);
    });
    it("saves where the file went before the message leaves, and doesn't send it otherwise", async () => {
        await testRoom(client, [...people(), bridged()]);
        const queued = item({ file });
        const keep = vi.fn(() => {
            expect([queued.uploaded, sent("/send/")]).toEqual([{ url: "mxc://beeper.local/file" }, []]);
            return Promise.resolve();
        });
        expect((await deliver(client, guard, queued, io(contents, keep))).kind).toBe("accepted");
        expect(keep).toHaveBeenCalledOnce();
        const full = () => Promise.reject(new Error("full"));
        const outcome = await deliver(client, guard, item({ id: "txn9", file }), io(contents, full));
        expect(outcome).toMatchObject({ kind: "rejected", reason: expect.stringMatching(/couldn't save/) as string });
        expect(sent("/send/")).toHaveLength(1);
    });
    it("won't put a file that was uploaded unlocked into a chat that is encrypted now", async () => {
        await testRoom(client, [...people(), bridged()]);
        remembers(true);
        const outcome = await deliver(client, guard, item({ file, uploaded: { url: "mxc://x/open" } }), io(contents));
        expect(outcome).toMatchObject({ kind: "rejected", reason: expect.stringMatching(/attach it again/) as string });
        expect(requests).toEqual([]);
    });
    it("says so when it is too big, gone, or can't be read, and sends nothing", async () => {
        await testRoom(client, [...people(), bridged()]);
        const big = () => Promise.resolve(new ArrayBuffer(2_000_000));
        answers["/media/config"] = () => json({ "m.upload.size": 1_048_576 });
        const why = async (read: () => Promise<ArrayBuffer | undefined>) => {
            const outcome = await deliver(client, guard, item({ file }), io(read));
            return outcome.kind === "rejected" ? outcome.reason : outcome.kind;
        };
        expect(await why(big)).toBe("Beeper accepts files up to 1 MB.");
        expect(await why(() => Promise.resolve(undefined))).toMatch(/no longer here/);
        expect(await why(() => Promise.reject(new Error("storage")))).toMatch(/couldn't be read/);
        expect([sent("/upload"), sent("/send/")]).toEqual([[], []]);
    });
    it("waits when the server is busy", async () => {
        await testRoom(client, [...people(), bridged()]);
        answers["/upload"] = () => json({ errcode: "M_LIMIT_EXCEEDED", retry_after_ms: 7000 }, 429);
        expect(await send()).toEqual({ kind: "later", ms: 7000 });
    });
});

describe("sending words", () => {
    const outcome = () => deliver(client, guard, item(), io(contents));

    it("says what became of the message", async () => {
        await testRoom(client, [...people(), bridged()]);
        expect(await outcome()).toEqual({ kind: "accepted" });
        answers["/send/"] = () => json({ errcode: "M_LIMIT_EXCEEDED", retry_after_ms: 10 }, 429);
        expect(await deliver(client, guard, item({ id: "txn2" }), io(contents))).toEqual({ kind: "later", ms: 1000 });
        answers["/send/"] = () => json({ errcode: "M_TOO_LARGE" }, 413);
        expect(await deliver(client, guard, item({ id: "txn3" }), io(contents))).toEqual({
            kind: "rejected",
            reason: "It's too big.",
        });
        answers["/send/"] = () => json({ errcode: "M_UNKNOWN" }, 500);
        expect(await deliver(client, guard, item({ id: "txn4" }), io(contents))).toEqual({ kind: "unknown" });
        answers["/send/"] = () => Promise.reject(new TypeError("network"));
        expect(await deliver(client, guard, item({ id: "txn5" }), io(contents))).toEqual({ kind: "unknown" });
        expect(guard.sending.size).toBe(0);
    });
    it("tries again by itself when the connection was gone before the message could leave", async () => {
        await testRoom(client, people());
        answers["/send/"] = () => {
            for (const entry of guard.sending.values()) entry.left = false;
            return Promise.reject(new TypeError("offline"));
        };
        expect(await deliver(client, guard, item(), io(contents))).toMatchObject({ kind: "later" });
        answers["/send/"] = () => json({ event_id: "$sent" });
        expect(await deliver(client, guard, item(), io(contents))).toEqual({ kind: "accepted" });
    });
    it("refuses to send to a chat the person left", async () => {
        const room = await testRoom(client, [...people(), bridged()]);
        room.updateMyMembership("leave");
        expect((await outcome()).kind).toBe("rejected");
        expect(requests).toEqual([]);
    });
    it("carries formatting, replies and edits", async () => {
        await testRoom(client, [...people(), bridged()]);
        const rich = [{ tag: "b" as const, children: ["hi"] }];
        const body = async (more: Partial<Queued>) => {
            await deliver(
                client,
                guard,
                item({ id: `txn-${requests.length}`, text: "**hi**", rich, ...more }),
                io(contents),
            );
            return sent("/send/").at(-1)?.body;
        };
        const html = { format: "org.matrix.custom.html", formatted_body: "<strong>hi</strong>" };
        expect(await body({ replyTo: { id: "$q", senderName: "Dana", text: "?" } })).toEqual({
            msgtype: "m.text",
            body: "**hi**",
            ...html,
            "m.mentions": {},
            "m.relates_to": { "m.in_reply_to": { event_id: "$q" } },
        });
        const thread = { id: "$q", last: "$latest" };
        expect(await body({ thread, replyTo: { id: "$q", senderName: "Dana", text: "?" } })).toEqual({
            msgtype: "m.text",
            body: "**hi**",
            ...html,
            "m.mentions": {},
            "m.relates_to": {
                rel_type: "m.thread",
                event_id: "$q",
                is_falling_back: true,
                "m.in_reply_to": { event_id: "$latest" },
            },
        });
        expect(await body({ edits: "$old" })).toEqual({
            msgtype: "m.text",
            body: "* **hi**",
            format: "org.matrix.custom.html",
            formatted_body: "* <strong>hi</strong>",
            "m.mentions": {},
            "m.new_content": { msgtype: "m.text", body: "**hi**", ...html, "m.mentions": {} },
            "m.relates_to": { rel_type: "m.replace", event_id: "$old" },
        });
    });
});

describe("sending a mention", () => {
    const rich: Rich[] = [{ tag: "p", children: ["Hi ", { tag: "mention", person: FRIEND, children: ["@Dana"] }] }];
    const link = `<p>Hi <a href="https://matrix.to/#/${encodeURIComponent(FRIEND)}">@Dana</a></p>`;
    const body = async (more: Partial<Queued>) => {
        await testRoom(client, [...people(), bridged()]);
        await deliver(client, guard, item({ text: "Hi @Dana", rich, ...more }), io(contents));
        return sent("/send/")[0]?.body;
    };
    it("links the person and names them", async () => {
        expect(await body({})).toMatchObject({ formatted_body: link, "m.mentions": { user_ids: [FRIEND] } });
    });
    it("tells only people an edit adds, but still names everyone in the new version", async () => {
        const now = { "m.new_content": { formatted_body: link, "m.mentions": { user_ids: [FRIEND] } } };
        expect(await body({ edits: "$old", told: [FRIEND] })).toMatchObject({ "m.mentions": {}, ...now });
        requests = [];
        expect(await body({ edits: "$old" })).toMatchObject({ "m.mentions": { user_ids: [FRIEND] }, ...now });
    });
});

describe("sending a picture with a smaller one", () => {
    const photo = { kind: "image", name: "a.jpg", mime: "image/jpeg", bytes: PLAIN.length } as const;
    const small = { width: 8, height: 6, bytes: 3 };
    const files = (id: string) =>
        Promise.resolve(new TextEncoder().encode(id.endsWith(".small") ? "sml" : PLAIN).buffer);
    const body = () => sent("/send/")[0]?.body as { info: Json };
    const send = () => deliver(client, guard, item({ file: photo, small }), io(files));
    it("uploads both, and locks both in an encrypted chat", async () => {
        await testRoom(client, [...people(), bridged()]);
        remembers(true);
        // What the message holds can only be seen before the library locks it.
        const item2 = item({ file: photo, small });
        await deliver(client, guard, item2, io(files));
        expect(sent("/upload")).toHaveLength(2);
        expect(item2.uploaded).toMatchObject({ file: { v: "v2" } });
        expect(item2.uploadedSmall).toMatchObject({ file: { v: "v2" } });
    });
    it("describes the small one", async () => {
        await testRoom(client, [...people(), bridged()]);
        await send();
        expect(body().info).toMatchObject({
            thumbnail_url: expect.stringMatching(/^mxc:/) as string,
            thumbnail_info: { mimetype: "image/jpeg", w: 8, h: 6, size: 3 },
        });
    });
    it("goes without it when it can't be uploaded", async () => {
        await testRoom(client, [...people(), bridged()]);
        const answer = answers["/upload"]!;
        let first = true;
        answers["/upload"] = () => {
            if (!first) return answer();
            first = false;
            return json({ errcode: "M_UNKNOWN" }, 500);
        };
        expect(await send()).toEqual({ kind: "accepted" });
        expect(body().info).not.toHaveProperty("thumbnail_url");
    });
});

describe("polls", () => {
    const poll = { options: [{ id: "a", text: "Friday" }, { id: "b", text: "Saturday" }], most: 2 }; // prettier-ignore
    const START = "org.matrix.msc3381.poll.start";
    const RESPONSE = "org.matrix.msc3381.poll.response";
    it("go out in the form bridges read", async () => {
        await testRoom(client, [...people(), bridged()]);
        expect(await deliver(client, guard, item({ text: "Which day?", poll }), io(contents))).toEqual({
            kind: "accepted",
        });
        const [request] = sent("/send/");
        expect(request?.path).toContain(`/send/${START}/txn1`);
        expect(request?.body).toEqual({
            "org.matrix.msc1767.text": "Which day?\n1. Friday\n2. Saturday",
            [START]: {
                kind: "org.matrix.msc3381.poll.disclosed",
                max_selections: 2,
                question: { "org.matrix.msc1767.text": "Which day?" },
                answers: [
                    { id: "a", "org.matrix.msc1767.text": "Friday" },
                    { id: "b", "org.matrix.msc1767.text": "Saturday" },
                ],
            },
            "m.mentions": {},
        });
    });
    it("take a vote, which names the poll and the answers", async () => {
        await testRoom(client, [...people(), bridged()]);
        await vote(client, guard, CHAT, "$poll", ["a"], go);
        expect(sent("/send/")[0]?.path).toContain(`/send/${RESPONSE}/`);
        expect(sent("/send/")[0]?.body).toEqual({
            "m.relates_to": { rel_type: "m.reference", event_id: "$poll" },
            [RESPONSE]: { answers: ["a"] },
        });
        expect(guard.sending.size).toBe(0);
    });
    it("lock a vote in an encrypted chat, and send none when that can't be told", async () => {
        const types: string[] = [];
        await testRoom(client, [...people(), bridged(), locked]);
        Object.assign(client, {
            sendEvent: (_c: string, _t: string, _b: unknown, id: string) => {
                types.push(guard.sending.get(id)?.type ?? "");
                return Promise.resolve({ event_id: "$vote" });
            },
        });
        await vote(client, guard, CHAT, "$poll", ["a"], go);
        expect(types).toEqual(["m.room.encrypted"]);
        await testRoom(client, [...people(), bridged(), raw("m.room.encrypted", FRIEND, { ciphertext: "x" })]);
        await expect(vote(client, guard, CHAT, "$poll", ["a"], go)).rejects.toThrow("Reload");
        await expect(vote(client, guard, CHAT, "$poll", ["a"], () => "Not here")).rejects.toThrow("Not here");
        expect(types).toHaveLength(1);
    });
});

describe("reactions and deletions", () => {
    it("holds the guard open only while each request runs, and takes a failed one off the screen", async () => {
        const room = await testRoom(client, [...people(), bridged(), text(FRIEND, "hi")]);
        await react(client, guard, CHAT, "$x", "👍", go);
        await redact(client, guard, CHAT, "$x", go);
        expect(requests.map((r) => r.method)).toEqual(["PUT", "PUT"]);
        answers["/send/"] = () => json({ errcode: "M_FORBIDDEN" }, 403);
        await expect(react(client, guard, CHAT, "$x", "🎉", go)).rejects.toBeInstanceOf(sdk.MatrixError);
        expect(
            room
                .getLiveTimeline()
                .getEvents()
                .filter((e) => e.status === sdk.EventStatus.NOT_SENT),
        ).toEqual([]);
        expect([guard.sending.size, guard.removing.size]).toEqual([0, 0]);
    });
});

describe("changing a chat", () => {
    const user = "/user/@me:beeper.com/rooms/!chat:beeper.local";
    const change = async (...args: [Parameters<typeof organise>[2], Parameters<typeof organise>[3]?]) => {
        requests.length = 0;
        await organise(client, CHAT, args[0], args[1]);
        return requests.map((r) => [r.method, r.path.split(/v3|com\.beeper\.inbox(?=\/user)/)[1], r.body]);
    };
    it("writes only what was asked for", async () => {
        const room = await testRoom(client, [...people(), bridged()]);
        const inbox = `${user}/inbox_state`;
        expect(await change({ archived: true }, { id: "$n", order: 5 })).toEqual([
            ["PUT", inbox, { done: { at_order: 5 } }],
        ]);
        expect(await change({ archived: true })).toEqual([["PUT", inbox, { done: {} }]]);
        expect(await change({ archived: false })).toEqual([["PUT", `${user}/account_data/com.beeper.inbox.done`, {}]]);
        expect(await change({ markedUnread: true }, { id: "$n" })).toEqual([["PUT", inbox, { marked_unread: true }]]);
        expect(await change({ markedUnread: false }, { id: "$n" })).toEqual([
            ["PUT", inbox, { marked_unread: false, read_markers: { "m.fully_read": "$n", "m.read": "$n" } }],
        ]);
        expect(await change({ lowPriority: true })).toEqual([["PUT", `${user}/tags/m.lowpriority`, {}]]);
        expect(await change({ lowPriority: false })).toEqual([["DELETE", `${user}/tags/m.lowpriority`, undefined]]);
        room.tags = { "m.favourite": { order: 0.5 } };
        expect(await change({ pinned: true })).toEqual([["PUT", `${user}/tags/m.favourite`, { order: 0.75 }]]);
        expect(await change({ pinned: false })).toEqual([["DELETE", `${user}/tags/m.favourite`, undefined]]);
        const mute = `${user}/account_data/com.beeper.mute`;
        const rule = "/pushrules/global/room/!chat:beeper.local";
        const muted = [
            ["PUT", rule, { actions: [] }],
            ["PUT", mute, { muted_until: -1 }],
        ];
        const loud = [
            ["DELETE", rule, undefined],
            ["PUT", mute, {}],
        ];
        expect(await change({ muted: true })).toEqual(muted);
        expect(await change({ muted: false })).toEqual(loud);
        // The network muted it, so there was no rule to remove.
        answers["/pushrules/"] = () => json({ errcode: "M_NOT_FOUND" }, 404);
        expect(await change({ muted: false })).toEqual(loud);
        answers["/pushrules/"] = () => json({ errcode: "M_FORBIDDEN" }, 403);
        await expect(change({ muted: false })).rejects.toBeInstanceOf(sdk.MatrixError);
    });
    it("says when only a part of a change was saved", async () => {
        await testRoom(client, [...people(), bridged()]);
        answers["/account_data/com.beeper.mute"] = () => json({ errcode: "M_FORBIDDEN" }, 403);
        await expect(change({ archived: true, muted: true })).rejects.toThrow(
            "Only a part of it was saved. Beeper didn't allow it.",
        );
        await expect(change({ muted: true })).rejects.toThrow("Only a part");
    });
    it("says when another rule keeps a chat muted, and leaves that rule alone", async () => {
        await testRoom(client, [...people(), bridged()]);
        const conditions = [{ kind: "event_match", key: "room_id", pattern: CHAT }];
        const override = [{ rule_id: CHAT, enabled: true, default: false, actions: [], conditions }];
        client.pushRules = { global: { override } } as unknown as sdk.IPushRules;
        await expect(change({ muted: false })).rejects.toThrow(/set in another app/);
        expect(requests.filter((r) => r.path.includes("/override/"))).toEqual([]);
        delete client.pushRules;
    });
});

it("never shows an address or an id when something is refused", () => {
    const error = (errcode: string, status = 400) =>
        refusal(new sdk.MatrixError({ errcode, error: "about !room:server" }, status, "https://matrix.example/!room"));
    expect(error("M_FORBIDDEN")).toBe("Beeper didn't allow it.");
    expect(error("M_UNKNOWN_TOKEN")).toBe("This browser is signed out.");
    expect(error("M_ODD")).toBe("Beeper answered with an error.");
    expect(refusal(new sdk.ConnectionError("!room"))).toBe("Can't reach Beeper.");
    expect(refusal(new Error("!room"))).toBe("Something went wrong before it left this browser.");
});

describe("a chat whose messages disappear", () => {
    const TIMER = "com.beeper.disappearing_timer";
    const send = async (timer: Json | undefined, more: Partial<Queued> = {}) => {
        await testRoom(client, [...people(), bridged(), ...(timer ? [state(TIMER, timer)] : [])]);
        await deliver(client, guard, item(more), io(contents));
        return sent("/send/")[0]?.body as Json;
    };
    it("marks what is sent there, so that every app lets it go", async () => {
        const timer = { type: "after_send", timer: 604_800_000 };
        expect((await send(timer))[TIMER]).toEqual(timer);
    });
    it("takes only a timer it knows from there, and nothing else that is written beside it", async () => {
        const odd = { type: "after_read_by_recipient", timer: 60_000, body: "x", nested: { a: 1 } };
        expect((await send(odd))[TIMER]).toEqual({ type: "after_read_by_recipient", timer: 60_000 });
    });
    it.each([
        { type: "other", timer: 1 },
        { type: "after_send", timer: "soon" },
        { type: "after_send", timer: -1 },
    ])("leaves out %j", async (timer) => expect(await send(timer)).not.toHaveProperty([TIMER]));
    it("goes by the chat's own record, not one under another name", async () => {
        const other = state(TIMER, { type: "after_send", timer: 1 }, "else");
        await testRoom(client, [...people(), bridged(), other]);
        await deliver(client, guard, item(), io(contents));
        expect(sent("/send/")[0]?.body).not.toHaveProperty([TIMER]);
    });
    it("leaves the mark out of edits, and where there is no timer", async () => {
        expect(await send({ type: "after_read", timer: 60_000 }, { edits: "$old" })).not.toHaveProperty([TIMER]);
        requests = [];
        expect(await send({})).not.toHaveProperty([TIMER]);
    });
});

it("sends a location the way bridges read it", async () => {
    await testRoom(client, [...people(), bridged()]);
    await deliver(client, guard, item({ text: "My location", spot: { lat: -59.9, long: 10.75 } }), io(contents));
    expect(sent("/send/m.room.message")[0]?.body).toMatchObject({
        msgtype: "m.location",
        body: "My location",
        geo_uri: "geo:-59.9,10.75",
    });
});

it("says that Beeper can't be reached when a request was cut off after waiting too long", () => {
    expect(refusal(new DOMException("aborted", "AbortError"))).toBe("Can't reach Beeper.");
    expect(refusal(new DOMException("late", "TimeoutError"))).toBe("Can't reach Beeper.");
    expect(refusal(new Error("odd"))).toBe("Something went wrong before it left this browser.");
});

it("sends a sticker as an event of its own kind", async () => {
    await testRoom(client, [...people(), bridged()]);
    const sticker = { kind: "sticker", name: "cat", mime: "image/webp", bytes: PLAIN.length } as const;
    expect(await deliver(client, guard, item({ text: "", file: sticker }), io(contents))).toEqual({ kind: "accepted" });
    const [request] = sent("/send/");
    expect(request?.path).toContain("/send/m.sticker/");
    expect(request?.body).toMatchObject({ body: "cat", url: "mxc://beeper.local/file" });
    expect(request?.body).not.toHaveProperty("msgtype");
});
it("doesn't blame Beeper for a request that was stopped here", async () => {
    const reach = vi.fn<typeof fetch>();
    const client = testClient(guardedFetch("https://matrix.example", newGuard(), undefined, reach));
    const stopped: unknown = await client.sendToDevice("m.unheard_of", new Map()).catch((e: unknown) => e);
    expect(refusal(stopped)).toBe("Beepette stopped it before it was sent.");
    expect(reach).not.toHaveBeenCalled();
});
