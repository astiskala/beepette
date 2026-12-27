import { useContext, useState } from "react";
import { SessionContext } from "./session.ts";
import { useTask } from "./useTask.ts";

const box = "h-9 w-full rounded-lg border border-edge bg-transparent px-3";
const quiet = "h-8 touch:h-10 rounded-lg border border-line px-3 font-medium hover:bg-hover";

/** What the form is open for. */
type Step = "set" | "change" | "remove";
const SAVE: Record<Step, string> = { set: "Turn on the lock", change: "Change", remove: "Turn off the lock" };

/** A field to type a passphrase in, marked so that password managers know what it is for. */
const Secret = ({ name, label, hint }: { name: string; label: string; hint: "current-password" | "new-password" }) => (
    <label className="block">
        <span className="mb-1 block font-medium">{label}</span>
        <input name={name} type="password" required autoComplete={hint} className={box} />
    </label>
);

/** Turns the passphrase lock on and off. The demo has nothing to lock. */
export function LockSetting() {
    const session = useContext(SessionContext);
    const [step, setStep] = useState<Step>();
    const { busy, error, run } = useTask();
    if (!session) return null;
    const on = session.hasLock();
    const save = async (data: FormData) => {
        const read = (name: string) => {
            const value = data.get(name);
            return typeof value === "string" ? value : "";
        };
        const next = step === "remove" ? undefined : read("next");
        if (next !== undefined && next !== read("again")) throw new Error("The two passphrases aren't the same.");
        await session.setLock(next, on ? read("current") : undefined);
        setStep(undefined);
    };
    return (
        <section className="mt-5 text-sm" aria-label="Passphrase lock">
            <h3 className="mb-1.5 px-1 text-xs font-semibold text-soft">Passphrase lock</h3>
            <div className="rounded-xl border border-line px-3 py-2.5">
                <p className="text-soft">
                    {on
                        ? "On. Beepette asks for your passphrase each time it opens."
                        : "Off. Turned on, the chats saved in this browser can't be read without your passphrase. It has nothing to do with your recovery key."}
                </p>
                {step ? (
                    <form
                        className="mt-3 space-y-3"
                        onSubmit={(e) => {
                            e.preventDefault();
                            const data = new FormData(e.currentTarget);
                            run(() => save(data));
                        }}
                    >
                        {on && <Secret name="current" label="Current passphrase" hint="current-password" />}
                        {step !== "remove" && (
                            <>
                                <Secret name="next" label="New passphrase" hint="new-password" />
                                <Secret name="again" label="New passphrase again" hint="new-password" />
                                <p className="text-soft">
                                    Several words are harder to guess. Nobody can recover it. If you forget it, you sign
                                    in and verify again. It protects against someone using this browser, less against
                                    someone who copies the whole disk.
                                </p>
                            </>
                        )}
                        {error && (
                            <p role="alert" className="text-danger">
                                {error}
                            </p>
                        )}
                        <div className="flex gap-2">
                            <button
                                type="submit"
                                disabled={busy}
                                className="h-8 touch:h-10 rounded-lg bg-accent px-3 font-medium text-on-accent disabled:opacity-60"
                            >
                                {SAVE[step]}
                            </button>
                            <button type="button" className={quiet} onClick={() => setStep(undefined)}>
                                Cancel
                            </button>
                        </div>
                    </form>
                ) : (
                    <div className="mt-2 flex flex-wrap gap-2">
                        {on ? (
                            <>
                                <button type="button" className={quiet} onClick={() => run(() => session.lockNow())}>
                                    Lock now
                                </button>
                                <button type="button" className={quiet} onClick={() => setStep("change")}>
                                    Change passphrase
                                </button>
                                <button type="button" className={quiet} onClick={() => setStep("remove")}>
                                    Turn off
                                </button>
                            </>
                        ) : (
                            <button type="button" className={quiet} onClick={() => setStep("set")}>
                                Set a passphrase
                            </button>
                        )}
                    </div>
                )}
            </div>
        </section>
    );
}
