// @vitest-environment happy-dom
import type { MatrixClient } from "matrix-js-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Json } from "../beeper/formats.ts";
import { guardedFetch, newGuard, type GuardState } from "./guard.ts";
import { MatrixSource } from "./source.ts";
import { BOT, CHAT, FRIEND, people, state, testClient, testRoom, text } from "./testing.ts";

const bridge = (more: Json = {}) =>
    state(
        "m.bridge",
        {
            bridgebot: BOT,
            protocol: { id: "whatsapp", displayname: "WhatsApp" },
            channel: more,
            "com.beeper.room_type.v2": "dm",
        },
        "bridge",
    );

let sent: Json[];
let paths: string[];
let client: MatrixClient;
let guard: GuardState;
let source: MatrixSource;
let answer: () => Promise<Response>;

const open = async (...events: Json[]) => {
    await testRoom(client, [...people(), ...events, text(FRIEND, "hi")]);
    source = new MatrixSource(undefined, () => undefined, guard);
    source.attach(client);
    source.setChanges("on");
};
const settle = () => vi.advanceTimersByTimeAsync(0);
const say = async (on: boolean, id = CHAT) => {
    source.typing(id, on);
    await settle();
};

beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    [sent, paths] = [[], []];
    guard = newGuard();
    answer = () => Promise.resolve(new Response("{}", { headers: { "Content-Type": "application/json" } }));
    const server: typeof fetch = (input, init) => {
        const path = decodeURIComponent(new URL(input instanceof Request ? input.url : input).pathname);
        if (!path.includes("/typing/")) return Promise.resolve(new Response("{}"));
        paths.push(path);
        sent.push(JSON.parse(init?.body as string) as Json);
        return answer();
    };
    client = testClient(guardedFetch("https://matrix.example", guard, undefined, server));
});
afterEach(() => void vi.useRealTimers());

describe("telling others that the person is typing", () => {
    it("says so once, again while it goes on, and says when it stops", async () => {
        await open(bridge());
        await say(true);
        await say(true);
        expect(sent).toEqual([{ typing: true, timeout: 10_000 }]);
        expect(paths[0]).toContain(`/rooms/${CHAT}/typing/`);
        await vi.advanceTimersByTimeAsync(5_000);
        await say(true);
        expect(sent).toHaveLength(2);
        await say(false);
        await say(false);
        expect(sent.slice(2)).toEqual([{ typing: false }]);
        await say(true);
        expect(sent).toHaveLength(4);
    });
    it("says nothing when nothing was typed", async () => {
        await open(bridge());
        await say(false);
        expect(sent).toEqual([]);
    });
    it("tells nobody in a request before it is accepted, or where it's unclear who would be told", async () => {
        await open(bridge({ "com.beeper.message_request": true }));
        await say(true);
        await say(true, "!other:s");
        expect(sent).toEqual([]);
    });
    it("tells nobody before this browser is verified", async () => {
        await open(bridge());
        source.setChanges("unverified");
        await say(true);
        expect(sent).toEqual([]);
    });
    it("drops one that waited too long, and carries on after a failure", async () => {
        await open(bridge());
        let fail: (e: Error) => void = () => undefined;
        answer = () => new Promise((_resolve, reject) => (fail = reject));
        await say(true);
        await vi.advanceTimersByTimeAsync(5_000);
        source.typing(CHAT, true);
        await vi.advanceTimersByTimeAsync(6_000);
        fail(new TypeError("offline"));
        await settle();
        expect(sent).toHaveLength(1);
        answer = () => Promise.resolve(new Response("{}"));
        await say(true);
        expect(sent).toHaveLength(2);
    });
    it("leaves no way open for a notice nobody asked for", async () => {
        await open(bridge());
        await say(true);
        await expect(client.sendTyping(CHAT, true, 1_000)).rejects.toThrow("refused");
        expect(sent).toHaveLength(1);
    });
});
