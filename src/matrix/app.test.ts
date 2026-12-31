// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { openDB } from "idb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Stage } from "../source/source.ts";
import { eraseAll, Vault } from "../storage/vault.ts";
import { MatrixSession } from "./app.ts";

const who = { userId: "@me:beeper.com", deviceId: "D", accessToken: "invented", homeserver: "https://matrix.example" };
const fake = vi.hoisted(() => ({
    flush: vi.fn(() => Promise.resolve()),
    start: vi.fn(() => Promise.resolve()),
    signOut: vi.fn(() => Promise.resolve(true)),
    signIn: vi.fn(),
    verification: undefined as ((v: "done" | "needed") => void) | undefined,
    changed: undefined as (() => void) | undefined,
    ended: undefined as (() => void) | undefined,
    close: vi.fn(() => Promise.resolve()),
    stop: vi.fn(),
    outbox: { settled: vi.fn(() => Promise.resolve(true)), unsaved: false },
    vault: undefined as { onLost?: () => void } | undefined,
}));
vi.mock("./session.ts", async () => {
    const { StartingSource } = await import("./saved.ts");
    return {
        passwordSignIn: fake.signIn,
        Connection: class {
            source = Object.assign(new StartingSource(undefined), {
                saved: () => ({ from: "the live source" }),
                outbox: fake.outbox,
            });
            constructed = Object.defineProperty(this.source, "unsaved", { get: () => fake.outbox.unsaved });
            start = fake.start;
            signOut = fake.signOut;
            stop = fake.stop;
            close = fake.close;
            verify = () => Promise.resolve();
            flush = fake.flush;
            constructor(
                ...a: [
                    string,
                    unknown,
                    unknown,
                    unknown,
                    { verification: () => void; changed: () => void; ended: () => void },
                ]
            ) {
                fake.verification = a[4].verification;
                fake.changed = a[4].changed;
                fake.ended = a[4].ended;
                fake.vault = a[2] as typeof fake.vault;
            }
        },
    };
});

/** Tabs of one browser: whoever holds the lock keeps it until what it runs has ended. */
let waiting: (() => void)[];
let taken: boolean;
const locks = {
    request: (_: string, how: LockOptions, run: (lock: unknown) => unknown) => {
        const grant = () => {
            taken = true;
            void Promise.resolve(run({})).then(() => {
                taken = false;
                waiting.shift()?.();
            });
        };
        if (!taken) grant();
        else if (how.ifAvailable) run(null);
        else {
            waiting.push(grant);
            how.signal?.addEventListener("abort", () => (waiting = waiting.filter((w) => w !== grant)));
        }
        return new Promise(() => undefined);
    },
};
/** The browser keeps the page aside when the person leaves it, or brings it back. */
const kept = (type: "pagehide" | "pageshow", persisted = true) =>
    window.dispatchEvent(Object.assign(new Event(type), { persisted }));
const reload = vi.fn();
const Channel = BroadcastChannel;

async function opened(): Promise<MatrixSession> {
    const session = new MatrixSession("https://matrix.example");
    await vi.waitFor(() => expect(session.stage().kind).not.toBe("opening"));
    return session;
}
const kinds = (s: MatrixSession): string[] => {
    const seen: string[] = [];
    s.subscribe(() => seen.push(s.stage().kind));
    return seen;
};
const openStage = (s: MatrixSession): Extract<Stage, { kind: "open" }> => {
    const now = s.stage();
    if (now.kind !== "open") throw new Error(now.kind);
    return now;
};
async function onDisk<T>(name: string): Promise<T | undefined> {
    const vault = await Vault.open();
    try {
        return await vault.get<T>(name);
    } finally {
        vault.close();
    }
}

beforeEach(() => {
    waiting = [];
    taken = false;
    vi.clearAllMocks();
    fake.signIn.mockResolvedValue(who);
    vi.stubGlobal("navigator", { locks });
    vi.stubGlobal("location", { reload });
    vi.stubGlobal("isSecureContext", true);
    // Tabs left over from earlier tests must not answer.
    const name = `test ${crypto.randomUUID()}`;
    vi.stubGlobal(
        "BroadcastChannel",
        class extends Channel {
            constructor() {
                super(name);
            }
        },
    );
    sessionStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

describe("opening the app", () => {
    it("asks to sign in, keeps the account, and opens it the next time", async () => {
        const session = await opened();
        expect(session.stage().kind).toBe("signed out");
        await session.signIn("me", "invented");
        expect(openStage(session)).toMatchObject({ userId: who.userId, verification: "checking" });
        fake.verification?.("done");
        expect(openStage(session).verification).toBe("done");
        taken = false;
        expect((await opened()).stage().kind).toBe("open");
    });
    it("shows the saved inbox and waits for it to mount before connecting", async () => {
        await eraseAll();
        const vault = await Vault.open();
        await vault.put({ session: who });
        vault.close();
        const inbox = Promise.withResolvers<undefined>();
        const session = new MatrixSession(who.homeserver, inbox.promise);
        await vi.waitFor(() => expect(session.stage().kind).toBe("open"));
        expect(fake.start).not.toHaveBeenCalled();
        inbox.resolve(undefined);
        await vi.waitFor(() => expect(fake.start).toHaveBeenCalledOnce());
    });
    it("stays signed out when signing in fails", async () => {
        await eraseAll();
        const session = await opened();
        fake.signIn.mockRejectedValue(new Error("That username or password isn't right."));
        await expect(session.signIn("me", "wrong")).rejects.toThrow("isn't right");
        expect([session.stage().kind, await onDisk("session")]).toEqual(["signed out", undefined]);
    });
    it("says so instead of staying blank when the browser blocks this site's data", async () => {
        const request = () => Promise.reject(new DOMException("The request was denied.", "SecurityError"));
        vi.stubGlobal("navigator", { locks: { request } });
        const stage = (await opened()).stage();
        expect(stage).toMatchObject({ kind: "broken", reason: expect.stringContaining("blocked site data") as string });
    });
    it("waits while another tab has the account, then takes over", async () => {
        taken = true;
        const session = await opened();
        expect(session.stage().kind).toBe("other tab");
        const seen = kinds(session);
        for (const go of waiting) go();
        await vi.waitFor(() => expect(seen.length).toBeGreaterThan(0));
        expect(["signed out", "open"]).toContain(session.stage().kind);
    });
    it("asks the other tab to step aside, which saves and starts again", async () => {
        const first = await opened();
        if (first.stage().kind === "signed out") await first.signIn("me", "invented");
        const second = await opened();
        expect(second.stage().kind).toBe("other tab");
        reload.mockClear();
        second.takeOver().catch(() => undefined);
        await vi.waitFor(() => expect(reload).toHaveBeenCalled());
        expect(await onDisk("snapshot")).toEqual({ from: "the live source" });
    });
    it("refuses a handoff when flushing the connection stalls", async () => {
        await eraseAll();
        await (await opened()).signIn("me", "invented");
        await vi.waitFor(() => expect(fake.start).toHaveBeenCalled());
        const second = await opened();
        const started = new Promise<void>((resolve) => {
            fake.flush.mockImplementationOnce(() => {
                resolve();
                return new Promise<void>(() => undefined);
            });
        });
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        try {
            const refused = expect(second.takeOver()).rejects.toThrow("couldn't be saved");
            await started;
            await vi.advanceTimersByTimeAsync(5000);
            await refused;
            expect(reload).not.toHaveBeenCalled();
        } finally {
            vi.useRealTimers();
        }
    });
    it("refuses a handoff when typing continues during the save", async () => {
        await eraseAll();
        const first = await opened();
        await first.signIn("me", "invented");
        await vi.waitFor(() => expect(fake.start).toHaveBeenCalled());
        const second = await opened();
        first.saveDrafts({ a: { text: "one" } });
        fake.outbox.settled.mockImplementationOnce(() => {
            first.saveDrafts({ a: { text: "two" } });
            return Promise.resolve(true);
        });
        reload.mockClear();
        await expect(second.takeOver()).rejects.toThrow("couldn't be saved");
        expect(reload).not.toHaveBeenCalled();
        await vi.waitFor(async () => expect(await onDisk("drafts")).toEqual({ a: { text: "two" } }));
    });
    it("keeps a tab open that holds something unsaved, and says so in the other", async () => {
        await eraseAll();
        await (await opened()).signIn("me", "invented");
        await vi.waitFor(() => expect(fake.start).toHaveBeenCalled());
        const second = await opened();
        fake.outbox.unsaved = true;
        reload.mockClear();
        await expect(second.takeOver()).rejects.toThrow("couldn't be saved");
        expect(reload).not.toHaveBeenCalled();
        fake.outbox.unsaved = false;
    });
    it("says so when the browser won't let it save", async () => {
        vi.spyOn(indexedDB, "open").mockImplementationOnce(() => {
            throw new Error("blocked");
        });
        expect((await opened()).stage()).toMatchObject({ kind: "broken" });
    });
    it("asks for HTTPS on a page that the browser gives no encryption", async () => {
        vi.stubGlobal("isSecureContext", false);
        expect((await opened()).stage()).toMatchObject({
            kind: "broken",
            reason: expect.stringContaining("HTTPS") as string,
        });
    });

    it("keeps the saved chats on screen when the connection can't start", async () => {
        const session = await opened();
        fake.start.mockRejectedValueOnce(new Error("no encryption"));
        await session.signIn("me", "invented");
        expect(openStage(session).source.snapshot().status).toEqual({
            kind: "offline",
            text: "Couldn't start. Reload to try again",
            stuck: true,
        });
    });
});

describe("leaving", () => {
    it("lets another tab have the account while the browser keeps this page aside, and starts afresh after", async () => {
        await eraseAll();
        await (await opened()).signIn("me", "invented");
        expect((await opened()).stage().kind).toBe("other tab");
        await vi.waitFor(() => expect(fake.start).toHaveBeenCalled());
        fake.stop.mockClear();
        kept("pagehide", false);
        expect(fake.stop).not.toHaveBeenCalled();
        kept("pagehide");
        expect(fake.stop).toHaveBeenCalled();
        // Neither the page that had the account nor the one that waited for it stands in the way.
        await vi.waitFor(() => expect([taken, waiting]).toEqual([false, []]));
        expect((await opened()).stage().kind).not.toBe("other tab");
        expect(reload).not.toHaveBeenCalled();
        kept("pageshow", false);
        expect(reload).not.toHaveBeenCalled();
        kept("pageshow");
        expect(reload).toHaveBeenCalled();
    });
    it("saves the chat list when the page is hidden", async () => {
        const session = await opened();
        await session.signIn("me", "invented");
        vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
        document.dispatchEvent(new Event("visibilitychange"));
        await vi.waitFor(async () => expect(await onDisk("snapshot")).toEqual({ from: "the live source" }));
    });
    it("keeps drafts for the next time, and drops one that was sent at once", async () => {
        const session = await opened();
        await session.signIn("me", "invented");
        expect(await session.drafts()).toEqual({});
        const draft = { a: { text: "Half a" } };
        session.saveDrafts(draft);
        await vi.waitFor(async () => expect(await onDisk("drafts")).toEqual(draft));
        expect(await session.drafts()).toEqual(draft);
        session.saveDrafts({});
        await vi.waitFor(async () => expect(await onDisk("drafts")).toEqual({}), { timeout: 200, interval: 10 });
    });
    it("keeps the draft on disk until the message it became is saved there, and warns before closing", async () => {
        const session = await opened();
        await session.signIn("me", "invented");
        const draft = { a: { text: "Half" } };
        session.saveDrafts(draft);
        await vi.waitFor(async () => expect(await onDisk("drafts")).toEqual(draft));
        const closing = () => {
            const e = new Event("beforeunload", { cancelable: true });
            window.dispatchEvent(e);
            return e.defaultPrevented;
        };
        fake.outbox.settled.mockResolvedValueOnce(false);
        fake.outbox.unsaved = true;
        session.saveDrafts({});
        await new Promise((r) => setTimeout(r, 50));
        expect([await onDisk("drafts"), closing()]).toEqual([draft, true]);
        fake.outbox.unsaved = false;
        document.dispatchEvent(new Event("visibilitychange"));
        session.saveDrafts({});
        await vi.waitFor(async () => expect(await onDisk("drafts")).toEqual({}));
        expect(closing()).toBe(false);
    });
    it("saves other drafts while a sent one waits for its message to be saved", async () => {
        const session = await opened();
        await session.signIn("me", "invented");
        session.saveDrafts({ a: { text: "Sent" }, b: { text: "Ha" } });
        await vi.waitFor(async () => expect(await onDisk("drafts")).toMatchObject({ a: {}, b: {} }));
        fake.outbox.settled.mockResolvedValue(false);
        // One goes and another starts, so their number stays the same.
        session.saveDrafts({ b: { text: "Half" }, c: { text: "New" } });
        const all = { a: { text: "Sent" }, b: { text: "Half" }, c: { text: "New" } };
        await vi.waitFor(async () => expect(await onDisk("drafts")).toEqual(all), { timeout: 200, interval: 10 });
        fake.outbox.settled.mockResolvedValue(true);
        await vi.waitFor(
            async () => expect(await onDisk("drafts")).toEqual({ b: { text: "Half" }, c: { text: "New" } }),
            { timeout: 4000 },
        );
    });
    it("tries again when a draft couldn't be saved, and warns before closing until then", async () => {
        const session = await opened();
        await session.signIn("me", "invented");
        const put = vi.spyOn(Vault.prototype, "put").mockRejectedValue(new Error("full"));
        session.saveDrafts({ a: { text: "Half" } });
        const closing = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
        await vi.waitFor(() => expect(closing()).toBe(true));
        put.mockRestore();
        await vi.waitFor(async () => expect(await onDisk("drafts")).toEqual({ a: { text: "Half" } }), {
            timeout: 4000,
        });
        expect(closing()).toBe(false);
    });
    it("locking waits for a draft removal already being written", async () => {
        const session = await opened();
        await session.signIn("me", "invented");
        session.saveDrafts({ a: { text: "Sent" } });
        await vi.waitFor(async () => expect(await onDisk("drafts")).toHaveProperty("a"));
        let finish!: () => void;
        const pending = new Promise<boolean>((resolve) => {
            finish = () => resolve(true);
        });
        fake.outbox.settled.mockReturnValueOnce(pending);
        session.saveDrafts({});
        const locking = session.lockNow();
        await new Promise((r) => setTimeout(r, 0));
        expect(reload).not.toHaveBeenCalled();
        finish();
        await locking;
        expect(reload).toHaveBeenCalledOnce();
        expect(await onDisk("drafts")).toEqual({});
    });
    it("a delayed retry cannot overwrite a newer draft already queued for storage", async () => {
        const session = await opened();
        await session.signIn("me", "invented");
        session.saveDrafts({ a: { text: "Sent" } });
        await vi.waitFor(async () => expect(await onDisk("drafts")).toHaveProperty("a"));
        fake.outbox.settled.mockResolvedValueOnce(false);
        session.saveDrafts({});
        const next = { b: { text: "New" } };
        session.saveDrafts(next);
        await vi.waitFor(async () => expect(await onDisk("drafts")).toEqual(next));
        // Flush any pending retry immediately.
        await session.lockNow();
        expect(await onDisk("drafts")).toEqual(next);
    });
    it("saves the latest draft when the page is hidden", async () => {
        const session = await opened();
        await session.signIn("me", "invented");
        session.saveDrafts({ a: { text: "Ha" } });
        session.saveDrafts({ a: { text: "Half" } });
        vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
        document.dispatchEvent(new Event("visibilitychange"));
        await vi.waitFor(async () => expect(await onDisk("drafts")).toEqual({ a: { text: "Half" } }), {
            timeout: 200,
            interval: 10,
        });
    });
    it.each([
        [true, "Signed out."],
        [false, "Beeper couldn't be told"],
    ])("erases everything on signing out, and is honest about the server (%s)", async (told, words) => {
        const session = await opened();
        await session.signIn("me", "invented");
        localStorage.setItem("beepette-ui", "{}");
        localStorage.setItem("beepette-share-usage", "no");
        fake.changed?.();
        fake.signOut.mockResolvedValueOnce(told);
        await session.signOut();
        document.dispatchEvent(new Event("visibilitychange"));
        expect(await indexedDB.databases()).toEqual([]);
        expect(localStorage.getItem("beepette-ui")).toBeNull();
        expect(localStorage.getItem("beepette-share-usage")).toBe("no");
        expect(sessionStorage.getItem("beepette-notice")).toContain(words);
        expect(reload).toHaveBeenCalledOnce();
    });
});

describe("the passphrase lock", () => {
    const right = "four invented plain words";
    async function locked(): Promise<MatrixSession> {
        await eraseAll();
        const first = await opened();
        await first.signIn("me", "invented");
        await first.setLock(right);
        expect(first.hasLock()).toBe(true);
        taken = false;
        return opened();
    }
    it("shows nothing until it is unlocked", async () => {
        const session = await locked();
        expect(session.stage()).toEqual({ kind: "locked" });
        await expect(session.unlock("wrong words")).rejects.toThrow("isn't right");
        expect(session.stage()).toEqual({ kind: "locked" });
        await session.unlock(right);
        expect(openStage(session).userId).toBe(who.userId);
    });
    it("saves, then locks by loading a fresh page", async () => {
        const session = await locked();
        await session.unlock(right);
        await session.lockNow();
        expect(reload).toHaveBeenCalledOnce();
    });
    it("can be left by erasing everything, for someone who forgot it", async () => {
        const session = await locked();
        await session.signOut();
        expect(await indexedDB.databases()).toEqual([]);
        expect(sessionStorage.getItem("beepette-notice")).toContain("couldn't be told");
    });
});

describe("the server an account belongs to", () => {
    const at = async (address: string) => {
        waiting = [];
        taken = false;
        const session = new MatrixSession(address);
        await vi.waitFor(() => expect(session.stage().kind).not.toBe("opening"));
        return session.stage();
    };
    it("is the only one that is ever given its key", async () => {
        await (await opened()).signIn("me", "invented");
        expect(await at("https://other.example")).toMatchObject({
            kind: "broken",
            reason: expect.stringMatching(/different server/) as string,
        });
        expect((await at("https://matrix.example")).kind).toBe("open");
    });
    it("is Beeper's own, and nothing close to it, for an account saved before it was kept", async () => {
        const vault = await Vault.open();
        const before = { userId: who.userId, deviceId: who.deviceId, accessToken: who.accessToken };
        await vault.put({ session: before });
        for (const other of ["beeper.com.evil.example", "staging.beeper.com", "matrix.beeper.com:8448", "beeper.com"]) {
            expect((await at(`https://${other}`)).kind).toBe("broken");
        }
        expect((await at("http://matrix.beeper.com")).kind).toBe("broken");
        expect((await at("https://matrix.beeper.com")).kind).toBe("open");
        expect(await onDisk("session")).toEqual({ ...who, homeserver: "https://matrix.beeper.com" });
    });
});

describe("when the browser drops the connection to its storage", () => {
    it("stops at once and starts the page again, but not over and over", async () => {
        const session = await opened();
        await session.signIn("me", "invented");
        session.saveDrafts({ chat: { text: "half a mess" } });
        fake.vault?.onLost?.();
        expect(fake.stop).toHaveBeenCalledTimes(1);
        await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
        expect(await onDisk("drafts")).toEqual({ chat: { text: "half a mess" } });

        fake.vault?.onLost?.();
        await vi.waitFor(() =>
            expect(openStage(session).source.snapshot().status.text).toBe(
                "Your browser closed the saved chats. Reload",
            ),
        );
        expect(reload).toHaveBeenCalledTimes(1);
    });
    it.each(["keeps", "wipes"])(
        "lets the person sign in when a page waited and the browser %s its data",
        async (how) => {
            vi.restoreAllMocks();
            fake.signIn.mockResolvedValue(who);
            await eraseAll();
            let last: IDBDatabase | undefined;
            const open = indexedDB.open.bind(indexedDB);
            vi.spyOn(indexedDB, "open").mockImplementation((...a) => {
                const r = open(...a);
                r.addEventListener("success", () => (last = r.result));
                return r;
            });
            const session = await opened();
            expect(session.stage().kind).toBe("signed out");
            last?.close();
            if (how === "wipes") await eraseAll();
            await session.signIn("me", "invented");
            expect(openStage(session).userId).toBe(who.userId);
            expect(await onDisk("session")).toEqual(who);
            expect(reload).not.toHaveBeenCalled();
            vi.restoreAllMocks();
        },
    );
});

describe("when Beeper ends the session", () => {
    /** Everything in the storage by name. */
    const names = async () => {
        const db = await openDB("beepette");
        const keys = await db.getAllKeys("records");
        db.close();
        return keys.map(String).sort();
    };
    const queued = { id: "q1", chatId: "!a:s", accountId: "wa", text: "On my way", at: 1, state: "unknown" };
    const file = { kind: "file", name: "list.txt", mime: "text/plain" };

    async function signedIn(): Promise<MatrixSession> {
        await eraseAll();
        fake.outbox.unsaved = false;
        const session = await opened();
        await session.signIn("me", "invented");
        await vi.waitFor(() => expect(fake.start).toHaveBeenCalled());
        return session;
    }

    it("keeps only what wasn't sent, and shows it instead of the chats from then on", async () => {
        const session = await signedIn();
        const vault = await Vault.open();
        await vault.put({
            outbox: [
                queued,
                { ...queued, id: "q2", text: "", file, state: "waiting" },
                { ...queued, id: "q3", text: "Once more", state: "waiting", doubt: true },
            ],
            drafts: {
                "!a:s": { text: "Half a tho", reply: { senderName: "Dana" } },
                "!b:s": { text: " " },
                "!q:s/$root": { text: "In a thread" },
            },
            "sync 0": { "!a:s": "chats" },
            "search !a:s": ["words of others"],
        });
        await vault.putFile("file:q2", new Blob(["boxes"]));
        await vault.putFile("picture:mxc://s/1", new Blob(["a face"]));
        vault.close();
        session.atEnd(() => [{ chatId: "!a:s", text: "", file: { name: "photo.png", data: new Blob(["pixels"]) } }]);
        reload.mockClear();
        fake.ended?.();
        await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
        expect(fake.close).toHaveBeenCalledOnce();
        const kept = await names();
        expect(kept).toEqual([expect.stringMatching(/^file:/), expect.stringMatching(/^file:/), "key", "left"]);
        expect(kept).toContain("file:q2");

        taken = false;
        const next = await opened();
        const stage = next.stage();
        if (stage.kind !== "ended") throw new Error(stage.kind);
        expect(stage.left).toEqual([
            { chat: "Unknown chat", text: "On my way", maybeSent: true },
            { chat: "Unknown chat", text: "", file: { id: "q2", name: "list.txt", mime: "text/plain" } },
            { chat: "Unknown chat", text: "Once more", maybeSent: true },
            { chat: "Unknown chat", text: "Half a tho" },
            { chat: "Unknown chat", text: "In a thread" },
            { chat: "Unknown chat", text: "", file: expect.objectContaining({ name: "photo.png" }) as unknown },
        ]);
        expect(JSON.stringify(stage.left)).not.toContain("Dana");
        const files = stage.left.flatMap((l) => l.file ?? []);
        expect(await Promise.all(files.map(async (f) => (await next.leftFile(f)).text()))).toEqual(["boxes", "pixels"]);
        await expect(next.leftFile({ id: "other", name: "", mime: "" })).rejects.toThrow("no longer here");

        await next.signOut();
        expect(sessionStorage.getItem("beepette-notice")).toMatch(/^Signed out/);
        expect(await indexedDB.databases()).toEqual([]);
    });
    it("finishes deleting if the page closed too early", async () => {
        await signedIn();
        const vault = await Vault.open();
        await vault.put({ left: [], snapshot: { chats: ["words"] } });
        vault.close();
        taken = false;
        expect((await opened()).stage()).toEqual({ kind: "ended", left: [] });
        expect(await names()).toEqual(["key", "left"]);
    });
    it("deletes nothing while something the person wrote can't be saved, and then goes on", async () => {
        await signedIn();
        fake.outbox.unsaved = true;
        reload.mockClear();
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        try {
            fake.ended?.();
            await vi.waitFor(() => expect(vi.getTimerCount()).toBe(1));
            expect(reload).not.toHaveBeenCalled();
            expect(await names()).toContain("session");
            fake.outbox.unsaved = false;
            await vi.advanceTimersByTimeAsync(1000);
        } finally {
            vi.useRealTimers();
        }
        await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
        expect(await names()).toEqual(["key", "left"]);
    });
});
