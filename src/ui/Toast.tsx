import { X } from "lucide-react";
import { useEffect, useState, type CSSProperties } from "react";
import { Spinner } from "./bits.tsx";
import { useLayout } from "./layout.ts";
import { undoLast } from "./notice.ts";
import { usePicking } from "./picking.ts";
import { useParts } from "./state.ts";

/** A short message at the bottom, often with a way to undo. It stays while someone points at it. */
export function Toast() {
    const { toast, selected, letterKeys, set } = useParts("toast", "selected", "letterKeys", "set");
    const { list } = useLayout();
    const picks = usePicking((s) => !!s.ids || !!s.busy);
    const [held, setHeld] = useState(false);
    // What failed stays until the person has dealt with it, and what is under way until it is over.
    const failed = !!toast?.again;
    const stays = failed || !!toast?.busy;
    const dismiss = () => {
        setHeld(false);
        set({ toast: undefined });
    };
    useEffect(() => {
        if (!toast || stays || held) return;
        const t = setTimeout(() => set({ toast: undefined }), 8000);
        return () => clearTimeout(t);
    }, [toast, stays, held, set]);
    const act = toast?.undo ?? toast?.again;
    const low = picks ? "bottom-32 phone:bottom-52" : "bottom-9 phone:bottom-24";
    return (
        // Beside the chat rather than on it, where it would look like a part of the messages.
        <div
            role="status"
            style={{ "--w": `${list}px` } as CSSProperties}
            className={`pointer-events-none fixed inset-x-0 z-40 flex justify-center px-2 md:top-auto md:right-auto md:left-14 md:w-(--w) ${picks ? "md:bottom-32" : "md:bottom-9"} ${selected ? "top-16" : low}`}
        >
            {toast && (
                /* eslint-disable-next-line jsx-a11y-x/no-static-element-interactions --
                   Only the time it stays depends on these. Its buttons do the work. */
                <div
                    className="toast pointer-events-auto flex max-w-xl items-center md:w-full gap-3 rounded-lg bg-ink py-1.5 pr-1.5 pl-3.5 text-sm text-page shadow-lg"
                    onPointerEnter={() => setHeld(true)}
                    onPointerLeave={() => setHeld(false)}
                    onFocus={() => setHeld(true)}
                    onBlur={() => setHeld(false)}
                >
                    {toast.busy && <Spinner />}
                    <span className="min-w-0 flex-1 wrap-anywhere">{toast.text}</span>
                    {act && (
                        <button
                            type="button"
                            className="shrink-0 rounded-md px-2 py-1 font-semibold underline underline-offset-2"
                            title={toast.undo && letterKeys ? "Undo (Z)" : undefined}
                            onClick={() => {
                                setHeld(false);
                                if (undoLast()) return;
                                dismiss();
                                act();
                            }}
                        >
                            {toast.undo ? "Undo" : "Try again"}
                        </button>
                    )}
                    {failed && (
                        <button
                            type="button"
                            aria-label="Dismiss"
                            className="grid size-7 touch:size-9 shrink-0 place-items-center rounded-md"
                            onClick={dismiss}
                        >
                            <X size={15} />
                        </button>
                    )}
                </div>
            )}
        </div>
    );
}
