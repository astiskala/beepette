import { ProjectLinks } from "./About.tsx";
import { KeyRound, X } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { ErrorBoundary } from "react-error-boundary";
import { fault } from "../source/health.ts";
import type { Session, Stage } from "../source/source.ts";
import { Label, Spinner } from "./Waiting.tsx";
import { unfinished, useKeptDrafts } from "./drafts.ts";
import { Ended } from "./Ended.tsx";
import { offersUsage } from "./health.ts";
import { UsageSetting } from "./UsageSetting.tsx";
import { Screen } from "./Screen.tsx";
import { useUi } from "./state.ts";
import { SessionContext } from "./session.ts";
import { useTask } from "./useTask.ts";

/** Sign-in and unlocking need none of the inbox or its controls. */
const App = lazy(async () => ({ default: (await import("./App.tsx")).App }));

/** What was typed in a field of a form. */
const field = (data: FormData, name: string): string => {
    const value = data.get(name);
    return typeof value === "string" ? value : "";
};

/** The page to sign in on. */
function SignIn({ session }: { session: Session }) {
    const { busy, error, run } = useTask();
    const [notice] = useState(() => sessionStorage.getItem("beepette-notice"));
    return (
        <Screen title="Sign in to Beepette">
            <p className="mt-1.5 text-soft">Your username and password go directly to Beeper.</p>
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
                        className="field h-10!"
                    />
                </label>
                <label className="block">
                    <span className="mb-1 block text-sm font-medium">Password</span>
                    <input
                        name="password"
                        type="password"
                        required
                        autoComplete="current-password"
                        className="field h-10!"
                    />
                </label>
                <a
                    href="https://help.beeper.com/quick-references/how-can-i-reset-or-set-a-password"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-block text-sm text-accent underline underline-offset-2"
                >
                    Create or reset a Beeper password
                </a>
                {error && (
                    <p role="alert" className="text-sm text-danger">
                        {error}
                    </p>
                )}
                <button type="submit" disabled={busy} className="btn btn-main h-10 w-full">
                    <Label busy={busy} now="Signing in">
                        Sign in
                    </Label>
                </button>
            </form>
            {offersUsage() && (
                <div className="-mx-3 mt-4">
                    <UsageSetting />
                </div>
            )}
            <p className="mt-5 text-sm text-soft">
                Only Beeper Cloud chats are available. Verify with another device or your recovery key to read encrypted
                messages and send messages.{" "}
                <a href="?demo" className="text-accent underline underline-offset-2">
                    Try it with made-up chats
                </a>
            </p>
            <p className="mt-3 text-xs text-soft">
                Beepette is an unofficial client.{" "}
                <a
                    href="https://www.beeper.com/terms"
                    target="_blank"
                    rel="noreferrer"
                    className="underline underline-offset-2"
                >
                    Beeper's terms
                </a>{" "}
                apply.
            </p>
            <ProjectLinks />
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
                        className="field h-10!"
                    />
                </label>
                {error && (
                    <p role="alert" className="text-sm text-danger">
                        {error}
                    </p>
                )}
                <button type="submit" disabled={busy} className="btn btn-main h-10 w-full">
                    <Label busy={busy} now="Opening">
                        Unlock
                    </Label>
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
                        className="side-btn mt-3 text-danger"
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

/** Asks to verify this browser, or to unlock older messages. It can be put off to look around first. */
function Verify({ backup }: { backup: boolean }) {
    const [hidden, setHidden] = useState(false);
    if (hidden) return null;
    return (
        <div
            role="region"
            aria-label={backup ? "Unlock older messages" : "Verify this browser"}
            className="flex items-center gap-3 border-b border-line bg-tint px-4 py-2 text-sm"
        >
            <KeyRound size={16} className="shrink-0 text-accent" />
            <p className="min-w-0 flex-1">
                {backup
                    ? "This browser is verified, but the key for older messages hasn't arrived."
                    : "Verify this browser to read your encrypted messages."}
            </p>
            <button type="button" onClick={() => useUi.getState().set({ dialog: "verify" })} className="btn btn-main">
                {backup ? "Unlock older messages" : "Verify"}
            </button>
            <button
                type="button"
                aria-label="Hide until next time"
                onClick={() => setHidden(true)}
                className="icon-btn"
            >
                <X size={16} />
            </button>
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
                className="btn btn-main mt-4 h-10"
                onClick={() => run(() => session.takeOver())}
            >
                <Label busy={busy} now="Waiting for the other tab">
                    Use Beepette here
                </Label>
            </button>
        </>
    );
}

/**
 * The chats, with the request to verify above them if that is needed. Only a page that shows the chats reads or keeps
 * drafts.
 */
function Open({
    session,
    stage,
    ready,
}: {
    session: Session;
    ready: () => void;
    stage: Extract<Stage, { kind: "open" }>;
}) {
    useKeptDrafts(session);
    useEffect(ready, [ready]);
    useEffect(() => session.atEnd(() => unfinished(useUi.getState())), [session]);
    return (
        <SessionContext value={session}>
            <div className="flex h-full flex-col">
                {(stage.verification === "needed" || stage.verification === "backup needed") && (
                    // Hiding one says nothing about the other.
                    <Verify key={stage.verification} backup={stage.verification === "backup needed"} />
                )}
                <div className="min-h-0 flex-1">
                    <App source={stage.source} />
                </div>
            </div>
        </SessionContext>
    );
}

/** While storage opens or the inbox loads. */
function Opening() {
    return (
        <main
            aria-busy="true"
            aria-label="Opening Beepette"
            className="grid h-full place-content-center place-items-center gap-5 bg-panel text-soft"
        >
            <img src="/icon.svg" alt="" width={44} height={44} />
            <span className="late">
                <Spinner size={20} />
            </span>
        </main>
    );
}

/** Shows the page that fits how far the session is, and then the chats. */
export function Start({ session, ready }: { session: Session; ready: () => void }) {
    const stage = useSyncExternalStore(
        useCallback((l: () => void) => session.subscribe(l), [session]),
        () => session.stage(),
    );
    switch (stage.kind) {
        case "opening":
            return <Opening />;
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
        case "ended":
            return <Ended session={session} left={stage.left} />;
        case "open":
            return (
                <ErrorBoundary
                    onError={() => fault("render")}
                    fallback={
                        <Screen title="Beepette can't open">
                            <p>Reload to try opening your chats again.</p>
                        </Screen>
                    }
                >
                    <Suspense fallback={<Opening />}>
                        <Open session={session} stage={stage} ready={ready} />
                    </Suspense>
                </ErrorBoundary>
            );
    }
}
