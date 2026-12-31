import type { GuardState } from "./guard.ts";
import { ClientEvent, HttpApiEvent, MatrixError, SyncState, type MatrixClient } from "matrix-js-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Json } from "../beeper/formats.ts";
import type { Vault } from "../storage/vault.ts";
import { Connection, passwordSignIn } from "./session.ts";

const HOME = "https://matrix.example";
let sent: Json[];
const answer = (status: number, body: Json) => {
    sent = [];
    vi.stubGlobal("fetch", (_url: unknown, init?: RequestInit) => {
        sent.push(JSON.parse(init?.body as string) as Json);
        return Promise.resolve(Response.json(body, { status }));
    });
};
afterEach(() => vi.unstubAllGlobals());

describe("signing in", () => {
    it("takes a username, a full address or an email", async () => {
        answer(200, { user_id: "@me:beeper.com", device_id: "D", access_token: "invented" });
        expect(await passwordSignIn(HOME, "me", "p")).toEqual({
            userId: "@me:beeper.com",
            deviceId: "D",
            accessToken: "invented",
            homeserver: HOME,
        });
        await passwordSignIn(HOME, "@me:beeper.com", "p");
        await passwordSignIn(HOME, "me@mail.example", "p");
        expect(sent.map((s) => s.identifier)).toEqual([
            { type: "m.id.user", user: "me" },
            { type: "m.id.user", user: "@me:beeper.com" },
            { type: "m.id.thirdparty", medium: "email", address: "me@mail.example" },
        ]);
    });
    it.each([
        [403, { errcode: "M_FORBIDDEN", error: "@me:beeper.com" }, "That username or password isn't right."],
        [429, { errcode: "M_LIMIT_EXCEEDED" }, "Too many attempts. Wait a few minutes, then try again."],
        [
            500,
            { errcode: "M_UNKNOWN", error: "@me:beeper.com" },
            "Beeper answered with an error (M_UNKNOWN). Try again.",
        ],
    ])("explains a refusal in plain words, without ids (%s)", async (status, body, words) => {
        answer(status, body);
        await expect(passwordSignIn(HOME, "me", "p")).rejects.toThrow(words);
    });
    it("says when Beeper can't be reached", async () => {
        vi.stubGlobal("fetch", () => Promise.reject(new TypeError("no network to matrix.example")));
        await expect(passwordSignIn(HOME, "me", "p")).rejects.toThrow("Can't reach Beeper.");
    });
});

describe("a connection", () => {
    const who = { userId: "@me:beeper.com", deviceId: "D", accessToken: "invented", homeserver: HOME };
    it("can't change anything, or be verified, before encryption has started", async () => {
        const vault = {} as unknown as Vault;
        const on = { verification: vi.fn(), changed: vi.fn(), ended: vi.fn() };
        const connection = new Connection(HOME, who, vault, undefined, on);
        expect(connection.source.snapshot().changes).toBe("starting");
        await expect(connection.verify("key")).rejects.toThrow("Encryption is still starting.");
    });
    it("allows no more changes once it has ended, whatever answers come late", () => {
        const connection = new Connection(HOME, who, {} as unknown as Vault, undefined, {
            verification: vi.fn(),
            changed: vi.fn(),
            ended: vi.fn(),
        });
        const { source } = connection;
        source.setChanges("on");
        const { client } = connection as unknown as { client: MatrixClient };
        client.emit(HttpApiEvent.SessionLoggedOut, new MatrixError({ errcode: "M_UNKNOWN_TOKEN" }));
        expect(source.snapshot()).toMatchObject({ changes: "ended", status: { kind: "offline" } });
        client.emit(ClientEvent.Sync, SyncState.Error, null);
        source.setChanges("on");
        expect(source.snapshot().changes).toBe("ended");
        expect(source.snapshot().status.text).toMatch(/ended this session/);
    });
    it.each(["storage", "encryption"])("does not resume startup after sign-out during %s", async (phase) => {
        const vault = {
            cryptoStoreKey: () => Promise.resolve(new Uint8Array(32)),
            get: vi.fn().mockResolvedValue(undefined),
            sweep: vi.fn().mockResolvedValue(undefined),
        };
        const connection = new Connection(HOME, who, vault as unknown as Vault, undefined, {
            verification: vi.fn(),
            changed: vi.fn(),
            ended: vi.fn(),
        });
        const { client } = connection as unknown as { client: MatrixClient };
        vi.spyOn(client, "logout").mockResolvedValue({});
        const sync = vi.spyOn(client, "startClient").mockResolvedValue(undefined);
        const init = vi.spyOn(client, "initRustCrypto").mockImplementation(async () => {
            if (phase === "encryption") await connection.signOut();
        });
        const starting = connection.start();
        if (phase === "storage") await connection.signOut();
        await starting;
        expect(init).toHaveBeenCalledTimes(phase === "storage" ? 0 : 1);
        expect(sync).not.toHaveBeenCalled();
        expect(connection.source.snapshot().changes).toBe("ended");
    });
    it("checks again whether it is verified, after that failed", async () => {
        const vault = {
            cryptoStoreKey: () => Promise.resolve(new Uint8Array(32)),
            get: vi.fn().mockResolvedValue(undefined),
            sweep: vi.fn().mockResolvedValue(undefined),
        };
        const verification = vi.fn();
        const on = { verification, changed: vi.fn(), ended: vi.fn() };
        const connection = new Connection(HOME, who, vault as unknown as Vault, undefined, on);
        const { client } = connection as unknown as { client: MatrixClient };
        vi.spyOn(client, "startClient").mockResolvedValue(undefined);
        vi.spyOn(client, "initRustCrypto").mockResolvedValue(undefined);
        const status = vi.fn().mockRejectedValueOnce(new Error("store busy")).mockResolvedValue(null);
        vi.spyOn(client, "getCrypto").mockReturnValue({
            getDeviceVerificationStatus: status,
        } as unknown as ReturnType<MatrixClient["getCrypto"]>);
        vi.spyOn(connection.source, "attach").mockReturnValue(undefined);
        await connection.start();
        client.emit(ClientEvent.Sync, SyncState.Prepared, null);
        await new Promise((r) => setTimeout(r));
        expect(connection.source.snapshot().changes).toBe("starting");
        client.emit(ClientEvent.Sync, SyncState.Syncing, SyncState.Prepared);
        await vi.waitFor(() => expect(connection.source.snapshot().changes).toBe("unverified"));
        expect(verification).toHaveBeenCalledWith("needed");
        client.emit(ClientEvent.Sync, SyncState.Syncing, SyncState.Syncing);
        expect(status).toHaveBeenCalledTimes(2);
        await connection.signOut();
    });
    it("stops everything else before it waits for the server to sign it out", async () => {
        const connection = new Connection(HOME, who, {} as unknown as Vault, undefined, {
            verification: vi.fn(),
            changed: vi.fn(),
            ended: vi.fn(),
        });
        const { client, guard } = connection as unknown as { client: MatrixClient; guard: GuardState };
        connection.source.setChanges("on");
        let answer = (): void => undefined;
        vi.spyOn(client, "logout").mockReturnValue(new Promise((r) => (answer = () => r({}))));
        const done = connection.signOut();
        expect([connection.source.snapshot().changes, guard.changes, guard.ended.signal.aborted]).toEqual([
            "ended",
            false,
            true,
        ]);
        answer();
        expect(await done).toBe(true);
    });
    it("cuts off what is under way when the server ends the session", () => {
        const connection = new Connection(HOME, who, {} as unknown as Vault, undefined, {
            verification: vi.fn(),
            changed: vi.fn(),
            ended: vi.fn(),
        });
        const { client, guard } = connection as unknown as { client: MatrixClient; guard: GuardState };
        client.emit(HttpApiEvent.SessionLoggedOut, new MatrixError({ errcode: "M_UNKNOWN_TOKEN" }));
        expect(guard.ended.signal.aborted).toBe(true);
    });
    it("says once that the server ended the session, and not when the person signs out", async () => {
        const start = (ended: () => void) =>
            new Connection(HOME, who, {} as unknown as Vault, undefined, {
                verification: vi.fn(),
                changed: vi.fn(),
                ended,
            }) as unknown as { client: MatrixClient; signOut: () => Promise<boolean> };
        const gone = new MatrixError({ errcode: "M_UNKNOWN_TOKEN" });
        const removed = vi.fn();
        const { client } = start(removed);
        client.emit(HttpApiEvent.SessionLoggedOut, gone);
        client.emit(HttpApiEvent.SessionLoggedOut, gone);
        expect(removed).toHaveBeenCalledOnce();
        const left = vi.fn();
        const leaving = start(left);
        vi.spyOn(leaving.client, "logout").mockImplementation(() => {
            leaving.client.emit(HttpApiEvent.SessionLoggedOut, gone);
            return Promise.reject(gone);
        });
        await leaving.signOut();
        expect(left).not.toHaveBeenCalled();
    });
    it("lets nothing out while the page is about to start again", () => {
        const connection = new Connection(HOME, who, {} as unknown as Vault, undefined, {
            verification: vi.fn(),
            changed: vi.fn(),
            ended: vi.fn(),
        });
        connection.source.setChanges("on");
        connection.stop();
        connection.source.setChanges("on");
        expect(connection.source.snapshot().changes).toBe("ended");
    });
});

describe("verifying with another device", () => {
    const who = { userId: "@me:beeper.com", deviceId: "D", accessToken: "invented", homeserver: HOME };
    /** A connection whose library answers as told.. */
    function connect(library: { pending?: object[]; ask?: () => Promise<object> }) {
        const connection = new Connection(HOME, who, {} as unknown as Vault, undefined, {
            verification: vi.fn(),
            changed: vi.fn(),
            ended: vi.fn(),
        });
        const { client, guard } = connection as unknown as { client: MatrixClient; guard: GuardState };
        const ask = vi.fn(library.ask ?? (() => Promise.reject(new Error("DEVICE unreachable"))));
        vi.spyOn(client, "getCrypto").mockReturnValue({
            getVerificationRequestsToDeviceInProgress: () => library.pending ?? [],
            requestOwnUserVerification: ask,
            getDeviceVerificationStatus: () => Promise.resolve(null),
        } as unknown as ReturnType<MatrixClient["getCrypto"]>);
        const verify = (closed = new AbortController().signal) => connection.verifyWithEmoji(vi.fn(), closed);
        return { connection, guard, ask, verify };
    }
    const shut = (guard: GuardState) =>
        expect([guard.emojiUser, guard.emojiDone, guard.signature]).toEqual([undefined, undefined, false]);

    it("opens the guard only while it runs, also when it fails", async () => {
        let during: unknown;
        const { guard, verify } = connect({
            ask: () => {
                during = [guard.emojiUser, guard.signature, guard.changes];
                return Promise.reject(new Error("DEVICE unreachable"));
            },
        });
        await expect(verify()).rejects.toThrow(/^Can't ask your other devices/);
        expect(during).toEqual([who.userId, true, false]);
        shut(guard);
    });
    it("never takes over a verification that another device started", async () => {
        const waiting = connect({ pending: [{ initiatedByMe: false }] });
        await expect(waiting.verify()).rejects.toThrow("Another verification is open.");
        expect(waiting.ask).not.toHaveBeenCalled();
        shut(waiting.guard);
        const cancel = vi.fn();
        const theirs = { initiatedByMe: false, isSelfVerification: true, pending: true, cancel };
        const late = connect({ ask: () => Promise.resolve(theirs) });
        await expect(late.verify()).rejects.toThrow("Another verification is open.");
        expect(cancel).not.toHaveBeenCalled();
        shut(late.guard);
    });
    it("cancels its own request when the dialog closes", async () => {
        const cancel = vi.fn(() => Promise.resolve());
        const dialog = new AbortController();
        const request = {
            initiatedByMe: true,
            isSelfVerification: true,
            pending: true,
            timeout: null,
            phase: 2,
            on: vi.fn(),
            off: vi.fn(),
            cancel,
        };
        const { guard, verify } = connect({ ask: () => Promise.resolve(request) });
        const result = expect(verify(dialog.signal)).rejects.toThrow();
        await vi.waitFor(() => expect(request.on).toHaveBeenCalled());
        dialog.abort();
        await result;
        expect(cancel).toHaveBeenCalledOnce();
        shut(guard);
    });
    it("runs one verification at a time, and none after the session ended", async () => {
        const asked = Promise.withResolvers<object>();
        const { connection, verify } = connect({ ask: () => asked.promise });
        const first = expect(verify()).rejects.toThrow();
        await expect(connection.verify("key")).rejects.toThrow("already in progress");
        asked.reject(new Error("gone"));
        await first;
        connection.stop();
        await expect(verify()).rejects.toThrow();
    });
});
