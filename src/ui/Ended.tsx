import { Copy, Download } from "lucide-react";
import { useState } from "react";
import type { Leftover, Session } from "../source/source.ts";
import { saveAs } from "./files.ts";
import { Screen } from "./Screen.tsx";
import { useTask } from "./useTask.ts";

const small =
    "flex h-8 touch:h-10 items-center gap-1.5 rounded-lg border border-line bg-page px-3 text-sm font-medium hover:bg-hover disabled:opacity-60";

/** One thing the person wrote and didn't send, with ways to keep it. */
function Item({ session, item }: { session: Session; item: Leftover }) {
    const { busy, error, run } = useTask();
    const [copied, setCopied] = useState(false);
    const { chat, text, file, maybeSent } = item;
    return (
        <li className="rounded-lg border border-line bg-page p-3">
            <p className="text-sm font-medium [overflow-wrap:anywhere]">{chat}</p>
            {maybeSent && <p className="text-xs text-soft">This one may have been sent.</p>}
            {text && <p className="mt-1 text-[15px] [overflow-wrap:anywhere] whitespace-pre-wrap">{text}</p>}
            {file && <p className="mt-1 text-sm text-soft [overflow-wrap:anywhere]">{file.name}</p>}
            <div className="mt-2 flex flex-wrap gap-2">
                {text && (
                    <button
                        type="button"
                        className={small}
                        disabled={busy}
                        onClick={() =>
                            run(async () => {
                                await navigator.clipboard.writeText(text);
                                setCopied(true);
                            })
                        }
                    >
                        <Copy size={14} />
                        {copied ? "Copied" : "Copy"}
                    </button>
                )}
                {file && (
                    <button
                        type="button"
                        className={small}
                        disabled={busy}
                        onClick={() => run(async () => saveAs(await session.leftFile(file), file.name))}
                    >
                        <Download size={14} />
                        Save file
                    </button>
                )}
            </div>
            {error && (
                <p role="alert" className="mt-2 text-sm text-danger">
                    {error}
                </p>
            )}
        </li>
    );
}

/** The page after Beeper ended the session. The chats are gone, and what wasn't sent can still be saved. */
export function Ended({ session, left }: { session: Session; left: Leftover[] }) {
    const { busy, error, run } = useTask();
    return (
        <Screen title="Beeper ended this session">
            <p className="mt-1.5 text-soft">
                This happens when the device named Beepette is removed from your account. The chats, pictures and search
                index saved in this browser were deleted. Your Beeper account stays as it is.
            </p>
            {left.length > 0 && (
                <section aria-labelledby="left" className="mt-5">
                    <h2 id="left" className="font-medium">
                        Not sent
                    </h2>
                    <p className="mt-0.5 text-sm text-soft">Copy or save what you still need. Signing in deletes it.</p>
                    <ul className="mt-3 space-y-2">
                        {left.map((item, i) => (
                            <Item key={i} session={session} item={item} />
                        ))}
                    </ul>
                </section>
            )}
            {error && (
                <p role="alert" className="mt-4 text-sm text-danger">
                    {error}
                </p>
            )}
            <button
                type="button"
                disabled={busy}
                onClick={() => run(() => session.signOut())}
                className="mt-5 h-10 w-full rounded-lg bg-accent px-4 font-medium text-on-accent disabled:opacity-60"
            >
                {left.length ? "Delete these and sign in again" : "Sign in again"}
            </button>
        </Screen>
    );
}
