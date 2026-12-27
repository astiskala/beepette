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
                    Enter your Beeper recovery key to trust this browser. Beepette doesn't save the key.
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
                        className="field"
                    />
                </label>
                {error && (
                    <p role="alert" className="text-sm text-danger">
                        {error}
                    </p>
                )}
                <div className="dialog-buttons">
                    <button type="button" onClick={onClose} className="btn">
                        Cancel
                    </button>
                    <button type="submit" disabled={busy} className="btn btn-main">
                        {busy ? "Verifying" : "Verify"}
                    </button>
                </div>
            </form>
        </Modal>
    );
}
