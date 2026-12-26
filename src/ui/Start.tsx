import { GitHub } from "./About.tsx";
import { KeyRound, X } from "lucide-react";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import type { Session, Stage } from "../source/source.ts";
import { App } from "./App.tsx";
import { useKeptDrafts } from "./drafts.ts";
import { Modal } from "./Modal.tsx";
import { SessionContext } from "./session.ts";
import { useTask } from "./useTask.ts";

const input = "h-10 w-full rounded-lg border border-edge bg-page px-3 text-[15px] outline-none focus:border-accent";
/** What was typed in a field of a form. */
const field = (data: FormData, name: string): string => {
    const value = data.get(name);
    return typeof value === "string" ? value : "";
};
const primary = "h-10 rounded-lg bg-accent px-4 font-medium text-on-accent disabled:opacity-60";

/** The layout that every page before the chats shares. */
function Screen({ title, children }: { title: string; children: ReactNode }) {
    return (
        <main className="grid h-full place-items-center overflow-y-auto bg-panel p-6">
            <div className="w-full max-w-sm">
                <img src="/icon.svg" alt="" width={44} height={44} />
                <h1 className="mt-5 text-xl font-semibold">{title}</h1>
                {children}
            </div>
        </main>
    );
}

/** The page to sign in on. */
function SignIn({ session }: { session: Session }) {
    const { busy, error, run } = useTask();
    const [notice] = useState(() => sessionStorage.getItem("beepette-notice"));
    return (
        <Screen title="Sign in to Beepette">
            <p className="mt-1.5 text-soft">
                Use your Beeper username and password. Your browser sends them straight to Beeper, and Beepette keeps
                neither.
            </p>
            {notice && (
                <p role="status" className="mt-4 rounded-lg bg-tint px-3 py-2 text-sm">
                    {notice}
                </p>
            )}
            <form
                className="mt-5 space-y-3"
                onSubmit={(e) => {
                    e.preventDefault();
                    const data = new FormData(e.currentTarget);
                    sessionStorage.removeItem("beepette-notice");
                    run(() => session.signIn(field(data, "user").trim(), field(data, "password")));
                }}
            >
                <label className="block">
                    <span className="mb-1 block text-sm font-medium">Username or email</span>
                    <input
                        name="user"
                        required
                        autoFocus
                        autoComplete="username"
                        autoCapitalize="none"
                        spellCheck={false}
                        className={input}
                    />
                </label>
                <label className="block">
                    <span className="mb-1 block text-sm font-medium">Password</span>
                    <input name="password" type="password" required autoComplete="current-password" className={input} />
                </label>
                {error && (
                    <p role="alert" className="text-sm text-danger">
                        {error}
                    </p>
                )}
                <button type="submit" disabled={busy} className={`${primary} w-full`}>
                    {busy ? "Signing in" : "Sign in"}
                </button>
            </form>
            <p className="mt-5 text-sm text-soft">
                Only chats held by Beeper Cloud show here. After you sign in, verify this browser with your recovery key
                to read encrypted messages and to send. Then opening a chat marks it as read, which others may see.{" "}
                <a href="?demo" className="text-accent underline underline-offset-2">
                    Try it with made-up chats
                </a>
            </p>
            <p className="mt-3 text-xs text-soft">
                Beepette is an independent, unofficial client. It is not made or endorsed by Beeper. Your account stays
                under{" "}
                <a
                    href="https://www.beeper.com/terms"
                    target="_blank"
                    rel="noreferrer"
                    className="underline underline-offset-2"
                >
                    Beeper's terms
                </a>
                , and you use Beepette at your own risk.
            </p>
            <GitHub />
        </Screen>
    );
}

/** The page that asks for the passphrase to open the saved data. */
function Unlock({ session }: { session: Session }) {
    const { busy, error, run } = useTask();
    const [forgot, setForgot] = useState(false);
    return (
        <Screen title="Beepette is locked">
            <form
                className="mt-4 space-y-3"
                onSubmit={(e) => {
                    e.preventDefault();
                    const passphrase = field(new FormData(e.currentTarget), "passphrase");
                    run(() => session.unlock(passphrase));
                }}
            >
                <label className="block">
                    <span className="mb-1 block text-sm font-medium">Passphrase</span>
                    <input
                        name="passphrase"
                        type="password"
                        required
                        autoFocus
                        autoComplete="current-password"
                        className={input}
                    />
                </label>
                {error && (
                    <p role="alert" className="text-sm text-danger">
                        {error}
                    </p>
                )}
                <button type="submit" disabled={busy} className={`${primary} w-full`}>
                    {busy ? "Opening" : "Unlock"}
                </button>
            </form>
            {forgot ? (
                <div className="mt-5 text-sm">
                    <p>
                        Nobody can recover it. You can delete the chats saved in this browser, along with any message
                        still waiting to be sent, then sign in and verify again. Your Beeper account stays as it is.
                    </p>
                    <button
                        type="button"
                        disabled={busy}
                        onClick={() => run(() => session.signOut())}
                        className="mt-3 h-8 rounded-lg border border-line px-3 font-medium text-danger hover:bg-hover"
                    >
                        Delete and sign in again
                    </button>
                </div>
            ) : (
                <button
                    type="button"
                    onClick={() => setForgot(true)}
                    className="mt-5 text-sm text-accent underline underline-offset-2"
                >
                    I forgot my passphrase
                </button>
            )}
        </Screen>
    );
}

/** Asks for the recovery key to verify this browser. It can be put off to look around first. */
function Verify({ session }: { session: Session }) {
    const { busy, error, run } = useTask();
    const [open, setOpen] = useState(false);
    const [hidden, setHidden] = useState(false);
    if (hidden) return null;
    return (
        <div
            role="region"
            aria-label="Verify this browser"
            className="flex items-center gap-3 border-b border-line bg-tint px-4 py-2 text-sm"
        >
            <KeyRound size={16} className="shrink-0 text-accent" />
            <p className="min-w-0 flex-1">Verify this browser to read your encrypted messages.</p>
            <button
                type="button"
                onClick={() => setOpen(true)}
                className="h-8 rounded-lg bg-accent px-3 font-medium text-on-accent"
            >
                Verify
            </button>
            <button
                type="button"
                aria-label="Hide until next time"
                onClick={() => setHidden(true)}
                className="icon-btn"
            >
                <X size={16} />
            </button>
            {open && (
                <Modal
                    label="Verify this browser"
                    onClose={() => setOpen(false)}
                    className="my-auto w-[min(28rem,calc(100vw-2rem))]"
                >
                    <form
                        className="space-y-3 p-5"
                        onSubmit={(e) => {
                            e.preventDefault();
                            const key = field(new FormData(e.currentTarget), "key");
                            run(() => session.verify(key));
                        }}
                    >
                        <h2 className="text-title font-semibold">Verify this browser</h2>
                        <p className="text-sm text-soft">
                            Enter your Beeper recovery key. Beepette uses it once and doesn't save it. Beeper will list
                            this browser as one of your trusted devices. From then on, opening a chat marks it as read,
                            which others may see.
                        </p>
                        <label className="block">
                            <span className="mb-1 block text-sm font-medium">Recovery key</span>
                            <input
                                name="key"
                                type="password"
                                required
                                autoFocus
                                autoComplete="off"
                                spellCheck={false}
                                className={input}
                            />
                        </label>
                        {error && (
                            <p role="alert" className="text-sm text-danger">
                                {error}
                            </p>
                        )}
                        <div className="flex gap-2">
                            <button type="submit" disabled={busy} className={primary}>
                                {busy ? "Verifying" : "Verify"}
                            </button>
                            <button
                                type="button"
                                onClick={() => setOpen(false)}
                                className="h-10 rounded-lg px-4 font-medium hover:bg-hover"
                            >
                                Cancel
                            </button>
                        </div>
                    </form>
                </Modal>
            )}
        </div>
    );
}

/** Offers to go on in this tab when Beepette is open in another. */
function TakeOver({ session }: { session: Session }) {
    const { busy, error, run } = useTask();
    return (
        <>
            {error && (
                <p role="alert" className="mt-3 text-sm text-danger">
                    {error}
                </p>
            )}
            <button
                type="button"
                disabled={busy}
                className="mt-4 h-9 rounded-lg bg-accent px-4 font-medium text-on-accent disabled:opacity-60"
                onClick={() => run(() => session.takeOver())}
            >
                {busy ? "Waiting for the other tab" : "Use Beepette here"}
            </button>
        </>
    );
}

/** Only a page that shows the chats reads or keeps drafts. */
function Open({ session, stage }: { session: Session; stage: Extract<Stage, { kind: "open" }> }) {
    useKeptDrafts(session);
    return (
        <SessionContext value={session}>
            <div className="flex h-full flex-col">
                {stage.verification === "needed" && <Verify session={session} />}
                <div className="min-h-0 flex-1">
                    <App source={stage.source} />
                </div>
            </div>
        </SessionContext>
    );
}

/** Shows the page that fits how far the session is, and then the chats. */
export function Start({ session }: { session: Session }) {
    const stage = useSyncExternalStore(
        (l) => session.subscribe(l),
        () => session.stage(),
    );
    switch (stage.kind) {
        case "opening":
            return <main aria-busy="true" aria-label="Opening Beepette" className="h-full bg-panel" />;
        case "other tab":
            return (
                <Screen title="Beepette is open in another tab">
                    <p className="mt-1.5 text-soft">
                        Only one tab can use your encryption keys safely. The other one is saved first, and what you are
                        writing there comes along. Files you attached there don't.
                    </p>
                    <TakeOver session={session} />
                </Screen>
            );
        case "broken":
            return (
                <Screen title="Beepette can't open">
                    <p className="mt-1.5 text-soft">{stage.reason}</p>
                </Screen>
            );
        case "locked":
            return <Unlock session={session} />;
        case "signed out":
            return <SignIn session={session} />;
        case "open":
            return <Open session={session} stage={stage} />;
    }
}
