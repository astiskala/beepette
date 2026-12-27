/** @file The dialogs on top of the page, and the title of those that ask nothing. */

import { X } from "lucide-react";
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

/** The title of a dialog that only shows something, with the button that closes it. It stays while the rest scrolls. */
export const DialogHead = ({
    title,
    onClose,
    children,
}: {
    title: string;
    onClose: () => void;
    children?: ReactNode;
}) => (
    <header className="flex shrink-0 items-start gap-2 border-b border-line py-3 pr-3 pl-5 max-[490px]:pl-4">
        <div className="flex min-h-8 min-w-0 flex-1 flex-col justify-center touch:min-h-10">
            <h2 className="text-title font-semibold">{title}</h2>
            {children}
        </div>
        <button type="button" className="icon-btn" aria-label="Close" title="Close (Esc)" onClick={onClose}>
            <X size={18} />
        </button>
    </header>
);
