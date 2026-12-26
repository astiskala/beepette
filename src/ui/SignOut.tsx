import { useContext, useState, type ReactNode } from "react";
import { SourceContext } from "./data.ts";
import { SessionContext } from "./session.ts";
import { useTask } from "./useTask.ts";

/** The last row of the settings, with whatever closes them. Asks twice, because it deletes local data. */
export function SignOut({ children }: { children: ReactNode }) {
    const session = useContext(SessionContext);
    const { busy, error, run } = useTask();
    const unsent = useContext(SourceContext)?.snapshot().unsent ?? 0;
    const [sure, setSure] = useState(false);
    if (!session) return <div className="mt-4 flex justify-end border-t border-line pt-3">{children}</div>;
    return (
        <div className="mt-4 border-t border-line pt-3 text-sm">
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
            <div className="flex items-center justify-between gap-2">
                <button
                    type="button"
                    disabled={busy}
                    onClick={() => (sure ? run(() => session.signOut()) : setSure(true))}
                    className="h-8 touch:h-10 rounded-lg border border-line px-3 font-medium text-danger hover:bg-hover"
                >
                    {busy ? "Signing out" : sure ? "Sign out and delete" : "Sign out"}
                </button>
                {children}
            </div>
        </div>
    );
}
