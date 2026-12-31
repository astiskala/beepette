import type { ReactNode } from "react";
import { Spinner } from "./bits.tsx";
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
                <div className="dialog-buttons">
                    <button type="button" className="btn" onClick={onClose}>
                        Cancel
                    </button>
                    <button
                        type="button"
                        disabled={busy || disabled}
                        className={`btn ${danger ? "btn-danger" : "btn-main"}`}
                        onClick={() => run(onConfirm)}
                    >
                        {busy && <Spinner />}
                        {action}
                    </button>
                </div>
            </div>
        </Modal>
    );
}
