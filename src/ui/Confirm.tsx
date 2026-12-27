import type { ReactNode } from "react";
import { Modal } from "./Modal.tsx";
import { useTask } from "./useTask.ts";

/** Asks before a step that others see or that can't be undone. It stays open, with the reason, if that fails. */
export function Confirm({
    label,
    title,
    action,
    disabled = false,
    danger = true,
    onConfirm,
    onClose,
    children,
}: {
    label: string;
    title: string;
    /** The words on the button that goes ahead. */
    action: string;
    disabled?: boolean;
    /** Whether something is lost. */
    danger?: boolean;
    /** Closes the dialog itself once it is done. */
    onConfirm: () => Promise<void>;
    onClose: () => void;
    children: ReactNode;
}) {
    const { busy, error, run } = useTask();
    return (
        <Modal label={label} onClose={onClose} className="my-auto w-[min(26rem,calc(100vw-2rem))]">
            <div className="flex max-h-[76vh] flex-col p-5">
                <h2 className="text-title font-semibold wrap-anywhere">{title}</h2>
                {children}
                {error && (
                    <p role="alert" className="mt-2 text-sm text-danger">
                        {error}
                    </p>
                )}
                <div className="mt-4 flex justify-end gap-2 text-sm font-medium">
                    <button type="button" className="rounded-lg px-3 py-1.5 hover:bg-hover" onClick={onClose}>
                        Cancel
                    </button>
                    <button
                        type="button"
                        disabled={busy || disabled}
                        className={`rounded-lg px-3 py-1.5 disabled:opacity-60 ${danger ? "bg-danger text-page" : "bg-accent text-on-accent"}`}
                        onClick={() => run(onConfirm)}
                    >
                        {action}
                    </button>
                </div>
            </div>
        </Modal>
    );
}
