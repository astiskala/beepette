import { useEffect, useRef, type ReactNode } from "react";
import { useBack } from "./back.ts";
import { OnTop } from "./onTop.ts";

/** A dialog on top of the page. It keeps the focus inside, and Escape closes it, as Back does on a phone. */
export function Modal({
    label,
    className,
    onClose,
    children,
}: {
    label: string;
    className: string;
    onClose: () => void;
    children: ReactNode;
}) {
    const ref = useRef<HTMLDialogElement>(null);
    useBack(true, onClose);
    useEffect(() => {
        const el = ref.current;
        el?.showModal();
        // Chrome would give the focus to an area that scrolls before any button in it.
        el?.querySelector<HTMLElement>("[data-first]")?.focus();
        return () => el?.close();
    }, []);
    return (
        /* eslint-disable-next-line jsx-a11y-x/click-events-have-key-events, jsx-a11y-x/no-noninteractive-element-interactions --
           A click outside closes it. Escape does the same through onClose. */
        <dialog
            ref={ref}
            aria-label={label}
            onClose={(e) => {
                // Strict Mode reopens the dialog before the cleanup's queued close event arrives.
                if (!e.currentTarget.open) onClose();
            }}
            onClick={(e) => e.target === e.currentTarget && onClose()}
            className={`mx-auto overflow-x-hidden overflow-y-auto rounded-xl border border-line bg-page text-ink shadow-2xl ${className}`}
        >
            <OnTop value={ref}>{children}</OnTop>
        </dialog>
    );
}
