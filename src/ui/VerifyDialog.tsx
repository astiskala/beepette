import { useContext } from "react";
import { Modal } from "./Modal.tsx";
import { SessionContext } from "./session.ts";
import { useTask } from "./useTask.ts";

/** Asks for the recovery key to verify this browser. */
export function VerifyDialog({ onClose }: { onClose: () => void }) {
    const session = useContext(SessionContext);
    const { busy, error, run } = useTask();
    if (!session) return null;
    return (
        <Modal label="Verify this browser" onClose={onClose} className="my-auto w-[min(28rem,calc(100vw-2rem))]">
            <form
                className="space-y-3 p-5"
                onSubmit={(e) => {
                    e.preventDefault();
                    const key = new FormData(e.currentTarget).get("key");
                    run(() => session.verify(typeof key === "string" ? key : "").then(onClose));
                }}
            >
                <h2 className="text-title font-semibold">Verify this browser</h2>
                <p className="text-sm text-soft">
                    Enter your Beeper recovery key to trust this browser. Beepette doesn’t save the key.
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
                        className="h-10 w-full rounded-lg border border-edge bg-page px-3 text-[15px] outline-none focus:border-accent"
                    />
                </label>
                {error && (
                    <p role="alert" className="text-sm text-danger">
                        {error}
                    </p>
                )}
                <div className="flex gap-2">
                    <button
                        type="submit"
                        disabled={busy}
                        className="h-10 rounded-lg bg-accent px-4 font-medium text-on-accent disabled:opacity-60"
                    >
                        {busy ? "Verifying" : "Verify"}
                    </button>
                    <button type="button" onClick={onClose} className="h-10 rounded-lg px-4 font-medium hover:bg-hover">
                        Cancel
                    </button>
                </div>
            </form>
        </Modal>
    );
}
