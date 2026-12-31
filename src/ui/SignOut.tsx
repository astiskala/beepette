import { useContext, useState } from "react";
import { Label } from "./bits.tsx";
import { SourceContext } from "./data.ts";
import { SessionContext } from "./session.ts";
import { useTask } from "./useTask.ts";

/** The last row of the settings, for someone who is signed in. Asks twice, because it deletes local data. */
export function SignOut() {
    const session = useContext(SessionContext);
    const { busy, error, run } = useTask();
    const unsent = useContext(SourceContext)?.snapshot().unsent ?? 0;
    const [sure, setSure] = useState(false);
    if (!session) return null;
    return (
        <div className="shrink-0 border-t border-line px-5 py-3 text-sm max-[490px]:px-4">
            {sure && (
                <p className="mb-2">
                    This signs out this browser and deletes the chats saved in it, along with any message still waiting
                    to be sent. Your Beeper account and other devices stay as they are.
                </p>
            )}
            {sure && unsent > 0 && (
                <p className="mb-2 text-danger">
                    {unsent === 1 ? "1 message hasn't" : `${unsent} messages haven't`} been sent yet and will be lost.
                    Copy what you need first.
                </p>
            )}
            {error && (
                <p role="alert" className="mb-2 text-danger">
                    {error}
                </p>
            )}
            {sure ? (
                <div className="dialog-buttons mt-0!">
                    <button type="button" autoFocus disabled={busy} className="btn" onClick={() => setSure(false)}>
                        Cancel
                    </button>
                    <button
                        type="button"
                        disabled={busy}
                        className="btn btn-danger"
                        onClick={() => run(() => session.signOut())}
                    >
                        <Label busy={busy} now="Signing out">
                            Sign out and delete
                        </Label>
                    </button>
                </div>
            ) : (
                <button type="button" className="side-btn text-danger" onClick={() => setSure(true)}>
                    Sign out
                </button>
            )}
        </div>
    );
}
