import { clearRest, leftFile, leftIn, setAside } from "./leftovers.ts";
import { fault } from "../source/health.ts";
import type { CompareEmoji, Drafts, Leftover, Session, Stage, Unfinished, Verification } from "../source/source.ts";
import { eraseAll, Vault } from "../storage/vault.ts";
import type { Connection, Credentials } from "./session.ts";
import { DraftStore } from "./draftStore.ts";
import { StartingSource, type Saved } from "./saved.ts";
import { SnapshotWriter } from "./snapshotWriter.ts";

/** A page that has to start again more often than this says so instead. */
const RESTART_EVERY = 60_000;
/** Where this tab notes when it last started again, in milliseconds. */
const RESTARTED = "beepette-restarted";

/** Beeper's own homeserver. */
const BEEPER = "https://matrix.beeper.com";
const ELSEWHERE =
    "This browser holds an account from a different server. Nothing was sent or deleted. Open the version of Beepette you signed in with.";

/** What tabs say to each other: one asks for the account, and the one that has it may be unable to let go. */
const ASK = "step aside";
const CANT = "unsaved";
/** How long to wait for the other tab to save and let go, in milliseconds. */
const STEP_ASIDE = 15_000;

/** How long until deleting the chats of an ended session is tried again, in milliseconds. */
const FINISH_AGAIN = 1_000;

/** Locking the page waits no longer than this for what is still being saved. */
const LOCK_WAIT = 5_000;

/** Without HTTPS a browser withholds encryption and tab locks. People meet this when they host their own copy. */
const INSECURE =
    "This page was opened over plain HTTP, where browsers switch off the encryption Beepette needs. Open it over HTTPS, or at 127.0.0.1 on the computer that serves it.";

/** Owns the page's one account. The Matrix library loads only after the saved chats are on screen. */
export class MatrixSession implements Session {
    private readonly listeners = new Set<() => void>();
    private now: Stage = { kind: "opening" };
    private vault: Vault | undefined;
    private connection: Connection | undefined;
    private source: StartingSource | undefined;
    private snapshots: SnapshotWriter | undefined;

    private draftStore: DraftStore | undefined;

    private readonly tabs = new BroadcastChannel("beepette");
    private holds = false;
    /** Tells what only the page holds of what the person is writing. */
    private unfinished: () => Unfinished[] = () => [];
    /** Gives the account to the next tab that waits for it, or stops waiting for it. */
    private readonly left = new AbortController();

    constructor(
        private readonly homeserver: string,
        private readonly inbox: Promise<void> = Promise.resolve(),
    ) {
        this.tabs.addEventListener("message", (e) => e.data === ASK && this.holds && void this.stepAside());
        void this.open().catch(() => {
            fault("storage");
            this.set({
                kind: "broken",
                reason: "Beepette can't open its saved data in this browser. Private windows and blocked site data can cause this.",
            });
        });
        window.addEventListener("beforeunload", (e) => {
            if (this.isUnsaved()) e.preventDefault();
        });
        document.addEventListener("visibilitychange", () => {
            if (document.visibilityState === "hidden") void this.save();
        });
        window.addEventListener("pagehide", (e) => e.persisted && this.setAside());
        window.addEventListener("pageshow", (e) => e.persisted && this.comeBack());
    }

    /** Calls back whenever the app moves to another stage. Returns a way to stop that. */
    subscribe(l: () => void): () => void {
        this.listeners.add(l);
        return () => void this.listeners.delete(l);
    }

    /** What the app should show now: sign-in, unlocking, or the chats. */
    stage(): Stage {
        return this.now;
    }

    /** Moves to another stage and tells everyone who listens. */
    private set(stage: Stage): void {
        this.now = stage;
        this.listeners.forEach((l) => l());
    }

    /** Opens the saved data in this tab, or asks for the passphrase first. */
    private async open(): Promise<void> {
        if (!isSecureContext) {
            this.set({ kind: "broken", reason: INSECURE });
            return;
        }
        await this.claimTab();
        if (await Vault.isLocked()) this.set({ kind: "locked" });
        else await this.enter(await Vault.open());
    }

    /** Goes on with the saved session, or to the sign-in page if there is none. */
    private async enter(vault: Vault): Promise<void> {
        this.keep(vault);
        const left = await leftIn(vault);
        if (left) {
            // The page may have closed before this was done.
            await clearRest(vault, left);
            this.set({ kind: "ended", left });
            return;
        }
        const [who, saved] = await Promise.all([vault.get<Credentials>("session"), vault.get<Saved>("snapshot")]);
        if (who && !(await this.belongs(vault, who))) this.set({ kind: "broken", reason: ELSEWHERE });
        else if (who) await this.start(vault, who, saved);
        else this.set({ kind: "signed out" });
    }

    /** The account's key must never reach another server. Accounts saved before that was kept get theirs written down. */
    private async belongs(vault: Vault, who: Credentials): Promise<boolean> {
        const saved = who.homeserver as string | undefined;
        if (saved !== undefined) return saved === this.homeserver;
        // Versions from before then were made for Beeper's own server.
        if (new URL(this.homeserver).origin !== BEEPER || !who.userId.endsWith(":beeper.com")) return false;
        who.homeserver = this.homeserver;
        await vault.put({ session: who });
        return true;
    }

    /** Holds on to the opened storage, and starts saving drafts in it. */
    private keep(vault: Vault): void {
        this.vault = vault;
        this.draftStore?.stop();
        this.draftStore = new DraftStore(
            vault,
            () => this.connection?.source.outbox.settled() ?? Promise.resolve(true),
        );
        vault.onLost = () => {
            fault("storage");
            this.restart();
        };
    }

    /** Opens the saved data with the person's passphrase. */
    async unlock(passphrase: string): Promise<void> {
        if (this.now.kind === "locked") await this.enter(await Vault.open(passphrase));
    }

    /** Whether a passphrase protects the saved data. */
    hasLock(): boolean {
        return this.vault?.locks ?? false;
    }

    /** Sets, changes or removes the passphrase. Changing or removing it takes the current one. */
    async setLock(next: string | undefined, current?: string): Promise<void> {
        if (!this.vault) throw new Error("Beepette is still opening. Try again in a moment.");
        await this.vault.setPassphrase(next, current);
    }

    /** Saves what it can in a few seconds, then reloads the page so that it asks for the passphrase. */
    async lockNow(): Promise<void> {
        await this.saveBeforeReload();
        // Only a fresh page is sure to hold no keys or messages in memory.
        location.reload();
    }

    /** Two tabs sharing one set of encryption keys could damage them, so only one may run. */
    private claimTab(): Promise<void> {
        return new Promise((resolve, reject) => {
            const { signal } = this.left;
            const hold = () => {
                if (signal.aborted) return undefined;
                this.holds = true;
                resolve();
                return new Promise<void>((release) => signal.addEventListener("abort", () => release()));
            };
            const asked = navigator.locks.request("beepette", { ifAvailable: true }, (lock) => {
                if (lock) return hold();
                this.set({ kind: "other tab" });
                navigator.locks.request("beepette", { signal }, hold).catch(() => undefined);
                return undefined;
            });
            // A browser that blocks this site's data turns locks down too.
            asked.catch(reject);
        });
    }

    /**
     * The person went to another page, and the browser may keep this one frozen for the Back button. It would hold on to
     * the account all that time, so that no tab could open it.
     */
    private setAside(): void {
        this.connection?.stop();
        void this.save();
        this.holds = false;
        this.left.abort();
    }

    /** Another tab may have used the account meanwhile, so nothing this page still holds may be saved over it. */
    private comeBack(): void {
        this.draftStore?.stop();
        this.snapshots?.stop();
        this.vault?.close();
        location.reload();
    }

    /** A fresh page gives up the keys, and finds the account taken by the tab that asked. */
    private async stepAside(): Promise<void> {
        const finished = await this.saveBeforeReload();
        if (!finished || this.isUnsaved() || this.draftStore?.unsaved) this.tabs.postMessage(CANT);
        else location.reload();
    }

    /**
     * Saves everything, and says whether that finished in time. Locking must hide the account even if storage hangs,
     * and a voluntary handoff can wait.
     */
    private async saveBeforeReload(): Promise<boolean> {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const timeout = new Promise<false>((resolve) => {
            timer = setTimeout(() => resolve(false), LOCK_WAIT);
        });
        try {
            return await Promise.race([this.save().then(() => true), timeout]);
        } finally {
            clearTimeout(timer);
        }
    }

    /** Whether something the person wrote isn't safely stored yet. */
    private readonly isUnsaved = (): boolean => !!this.connection?.source.unsaved || !!this.draftStore?.trouble;

    /** Asks the tab that has Beepette open to save and let go, then opens it here. */
    async takeOver(): Promise<void> {
        const end = new AbortController();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const answer = new Promise<never>((_, reject) => {
            const no = (words: string) => () => reject(new Error(words));
            const kept = no("The other tab holds something that couldn't be saved. Look there first.");
            this.tabs.addEventListener("message", (e) => e.data === CANT && kept(), end);
            timer = setTimeout(no("The other tab doesn't answer. Close it and this one will carry on."), STEP_ASIDE);
        });
        const mine = new Promise<void>((resolve) => {
            const stop = this.subscribe(() => {
                if (this.now.kind === "other tab") return;
                resolve();
            });
            end.signal.addEventListener("abort", stop);
        });
        this.tabs.postMessage(ASK);
        await Promise.race([mine, answer]).finally(() => {
            clearTimeout(timer);
            end.abort();
        });
    }

    /** Shows the saved chats at once, and connects in the background. */
    private async start(vault: Vault, who: Credentials, saved?: Saved): Promise<void> {
        const source = new StartingSource(saved);
        this.source = source;
        const open = (verification: Verification) =>
            this.set({ kind: "open", source, userId: who.userId, verification });
        open("checking");
        try {
            // The inbox loads separately. Wait for React to commit the saved chats before competing for bandwidth.
            await this.inbox;
            if (this.vault !== vault) return;
            const { Connection } = await import("./session.ts");
            if (this.vault !== vault) return;
            const snapshots = new SnapshotWriter(async () => {
                if (this.connection) await vault.put({ snapshot: this.connection.source.saved() });
            });
            this.snapshots = snapshots;
            this.connection = new Connection(this.homeserver, who, vault, saved, {
                verification: (v) =>
                    this.snapshots === snapshots && this.now.kind === "open" && this.now.verification !== v && open(v),
                changed: snapshots.changed,
                ended: () => void this.finish(vault),
            });
            source.connect(this.connection.source);
            await this.connection.start();
        } catch {
            fault("startup");
            source.fail("Couldn't start. Reload to try again");
        }
    }

    /**
     * The browser closed the storage under a running account. The encryption library can't open its own again, and
     * keys that arrive now would be lost, so nothing more is received and the page starts afresh.
     */
    private restart(): void {
        if (!this.connection) return;
        this.connection.stop();
        const before = Number(sessionStorage.getItem(RESTARTED));
        if (Date.now() - before < RESTART_EVERY) {
            this.source?.fail("Your browser closed the saved chats. Reload");
            return;
        }
        sessionStorage.setItem(RESTARTED, String(Date.now()));
        void this.save().finally(() => location.reload());
    }

    /**
     * Deletes the chats after Beeper ended the session, and keeps what the person hasn't sent. That has to be saved
     * first, so this waits as long as something can't be.
     */
    private async finish(vault: Vault): Promise<void> {
        const saved = await this.saveBeforeReload();
        const { connection, source } = this;
        if (this.vault !== vault || !connection || !source) return;
        try {
            if (!saved || this.isUnsaved() || this.draftStore?.unsaved) throw new Error("Not saved yet.");
            const { chats, merged } = source.snapshot();
            const names = new Map([...chats, ...merged].map((c) => [c.id, c.name]));
            const left = await setAside(vault, (id) => names.get(id), this.unfinished());
            this.draftStore?.stop();
            this.snapshots?.stop();
            await connection.close();
            await clearRest(vault, left);
        } catch {
            setTimeout(() => void this.finish(vault), FINISH_AGAIN);
            return;
        }
        // Only a fresh page is sure to hold no messages in memory.
        location.reload();
    }

    /** Asks for what only the page holds, should Beeper end the session. */
    atEnd(unfinished: () => Unfinished[]): () => void {
        this.unfinished = unfinished;
        return () => (this.unfinished = () => []);
    }

    /** Opens a file that was left when Beeper ended the session. */
    leftFile(file: NonNullable<Leftover["file"]>): Promise<Blob> {
        if (!this.vault) return Promise.reject(new Error("Beepette is still opening. Try again in a moment."));
        return leftFile(this.vault, file);
    }

    /** The drafts from last time. */
    async drafts(): Promise<Drafts> {
        return this.draftStore?.load() ?? {};
    }

    /** Saves the drafts a moment later. */
    saveDrafts(drafts: Drafts): void {
        this.draftStore?.change(drafts);
    }

    /** Writes everything that still waits to be saved. */
    private async save(): Promise<void> {
        await Promise.all([
            this.snapshots?.flush(),
            this.draftStore?.flush(),
            this.connection?.flush().catch(() => undefined),
        ]);
    }

    /** Signs in with a username and password. The password isn't kept. */
    async signIn(user: string, password: string): Promise<void> {
        if (!this.vault) throw new Error("Beepette is still opening. Try again in a moment.");
        // A private window can lose everything while it waits. Nothing is saved yet, so a new start costs nothing.
        await this.vault.get("session").catch(async () => this.keep(await Vault.open()));
        const { passwordSignIn } = await import("./session.ts");
        const who = await passwordSignIn(this.homeserver, user, password);
        await this.vault.put({ session: who });
        await this.start(this.vault, who);
    }

    /** Verifies this browser with the recovery key, which isn't kept. */
    async verify(recoveryKey: string): Promise<void> {
        if (!this.connection) throw new Error("Still connecting. Try again in a moment.");
        await this.connection.verify(recoveryKey);
    }

    /** Asks another verified device to verify this browser. */
    async verifyWithEmoji(compare: CompareEmoji, signal: AbortSignal): Promise<void> {
        if (!this.connection) throw new Error("Still connecting. Try again in a moment.");
        await this.connection.verifyWithEmoji(compare, signal);
    }

    /** Signs out and erases what was stored in this browser, except the choice to share feature counts. */
    async signOut(): Promise<void> {
        const { connection, vault } = this;
        const over = this.now.kind === "ended";
        // Dropped first, so a late save can't bring chats back.
        this.draftStore?.stop();
        this.draftStore = undefined;
        this.connection = undefined;
        this.vault = undefined;
        this.snapshots?.stop();
        this.snapshots = undefined;
        const told = over || ((await connection?.signOut()) ?? false);
        vault?.close();
        await eraseAll();
        localStorage.removeItem("beepette-ui");
        sessionStorage.setItem(
            "beepette-notice",
            told
                ? "Signed out. This browser no longer holds your chats."
                : "Your chats are gone from this browser, but Beeper couldn't be told. Remove the device named Beepette in Beeper's settings.",
        );
        // A fresh page guarantees nothing stays in memory.
        location.reload();
    }
}
