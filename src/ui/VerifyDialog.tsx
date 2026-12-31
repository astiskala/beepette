import { useContext, useEffect, useRef, useState } from "react";
import type { CompareEmoji } from "../source/source.ts";
import { Spinner } from "./bits.tsx";
import { Modal } from "./Modal.tsx";
import { SessionContext, useVerification } from "./session.ts";
import { useTask } from "./useTask.ts";

/** What the other device and this one should both show, and where the answer goes. */
interface Comparison {
    emoji: Parameters<CompareEmoji>[0];
    answer: Parameters<CompareEmoji>[1];
    /** The person said that they match. */
    confirmed?: boolean;
}

/** Leads through the comparison with the other device, from the request to its end. */
function Compare({
    now,
    onAnswer,
    onCancel,
}: {
    now: Comparison | undefined;
    onAnswer: (same: boolean) => void;
    onCancel: () => void;
}) {
    const asks = now && !now.confirmed;
    return (
        <>
            {/* One element throughout, so that each step is read out. */}
            <p role="status" className="flex items-center gap-2 text-sm text-soft">
                {!asks && <Spinner />}
                {!now && "Open Beeper on a verified device and accept the request."}
                {asks && "Check that both devices show these emojis in the same order."}
                {now?.confirmed && "Waiting for the other device to finish."}
            </p>
            {asks ? (
                <>
                    <ol aria-label="Verification emojis" className="flex flex-wrap justify-center gap-2">
                        {now.emoji.map(([symbol, name], i) => (
                            // The same emoji can come twice.
                            <li key={i} className="min-w-16 rounded-lg bg-tint px-1.5 py-2 text-center">
                                <span aria-hidden="true" className="block text-2xl">
                                    {symbol}
                                </span>
                                <span className="block text-xs">{name}</span>
                            </li>
                        ))}
                    </ol>
                    <div className="dialog-buttons">
                        <button type="button" className="btn" onClick={() => onAnswer(false)}>
                            They don't match
                        </button>
                        <button type="button" className="btn btn-main" onClick={() => onAnswer(true)}>
                            They match
                        </button>
                    </div>
                </>
            ) : (
                <div className="dialog-buttons">
                    <button type="button" className="btn" onClick={onCancel}>
                        Cancel
                    </button>
                </div>
            )}
        </>
    );
}

/**
 * Verifies this browser with another device or the recovery key. If the other device didn't pass on the key for older
 * messages, it goes on to ask for the recovery key. Closing it cancels a comparison.
 */
export function VerifyDialog({ onClose }: { onClose: () => void }) {
    const session = useContext(SessionContext);
    const verification = useVerification();
    const { busy, error, run } = useTask();
    const attempt = useRef<AbortController>(null);
    const [comparing, setComparing] = useState(false);
    const [comparison, setComparison] = useState<Comparison>();
    useEffect(() => () => attempt.current?.abort(), []);
    useEffect(() => {
        if (verification === "done") onClose();
    }, [verification, onClose]);
    if (!session) return null;

    const backup = verification === "backup needed";
    const title = backup ? "Unlock older messages" : "Verify this browser";
    const compare = () => {
        attempt.current = new AbortController();
        const { signal } = attempt.current;
        setComparing(true);
        setComparison(undefined);
        run(() =>
            session
                .verifyWithEmoji((emoji, answer) => setComparison({ emoji, answer }), signal)
                .finally(() => setComparing(false)),
        );
    };
    return (
        <Modal label={title} onClose={onClose} className="my-auto w-[min(28rem,calc(100vw-2rem))]">
            <div className="space-y-3 p-5">
                <h2 className="text-title font-semibold">{title}</h2>
                {comparing ? (
                    <Compare
                        now={comparison}
                        onCancel={onClose}
                        onAnswer={(same) => {
                            setComparison(same && comparison ? { ...comparison, confirmed: true } : undefined);
                            comparison?.answer(same);
                        }}
                    />
                ) : (
                    <>
                        {!backup && (
                            <>
                                <p className="text-sm text-soft">
                                    Compare emojis with a device where you already use Beeper.
                                </p>
                                <button
                                    type="button"
                                    data-first
                                    disabled={busy}
                                    onClick={compare}
                                    className="btn btn-main w-full"
                                >
                                    Verify with another device
                                </button>
                            </>
                        )}
                        <form
                            className={backup ? "space-y-3" : "space-y-3 border-t border-line pt-3"}
                            onSubmit={(e) => {
                                e.preventDefault();
                                const key = new FormData(e.currentTarget).get("key");
                                run(() => session.verify(typeof key === "string" ? key : ""));
                            }}
                        >
                            <p className="text-sm text-soft">
                                {backup
                                    ? "This browser is verified. Enter your Beeper recovery key to open the backup of older messages."
                                    : "Or enter your Beeper recovery key."}{" "}
                                Beepette doesn't save the key.
                            </p>
                            <label className="block">
                                <span className="mb-1 block text-sm font-medium">Recovery key</span>
                                <input
                                    name="key"
                                    type="password"
                                    required
                                    autoFocus={backup}
                                    autoComplete="off"
                                    spellCheck={false}
                                    disabled={busy}
                                    className="field"
                                />
                            </label>
                            <div className="dialog-buttons">
                                <button type="button" onClick={onClose} className="btn">
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    disabled={busy}
                                    className={`btn ${backup ? "btn-main" : "border border-line"}`}
                                >
                                    {busy && <Spinner />}
                                    {backup ? "Unlock" : "Verify"}
                                </button>
                            </div>
                        </form>
                    </>
                )}
                {error && (
                    <p role="alert" className="text-sm text-danger">
                        {error}
                    </p>
                )}
            </div>
        </Modal>
    );
}
