/** @file What stands above and below the list while chats are picked: how many there are, and what to do to them. */

import { X } from "lucide-react";
import { useEffect, useRef } from "react";
import type { Conversation } from "../domain/inbox.ts";
import { useBack } from "./back.ts";
import { bulkActions } from "./bulk.ts";
import { useSource } from "./data.ts";
import { pickedOf, stopPicking, toggleAll, usePicking } from "./picking.ts";
import { useUi } from "./state.ts";

/** The square that shows whether a chat is picked. What is around it says the same to a screen reader. */
export function Tick({ on, className = "" }: { on: boolean | "mixed"; className?: string }) {
    return <span aria-hidden data-on={on} className={`tick ${className}`} />;
}

/** In place of the list's name: how many are picked or changed so far, and a way to pick them all. */
export function PickHead({ order }: { order: Conversation[] }) {
    const picking = usePicking();
    const { busy } = picking;
    const n = pickedOf(order, picking).length;
    const all = n > 0 && n === order.length ? true : n > 0 && "mixed";
    const box = useRef<HTMLButtonElement>(null);
    useBack(!busy, stopPicking);
    useEffect(() => {
        // The button that led here is gone.
        if (document.activeElement === document.body) box.current?.focus();
    }, []);
    return (
        <>
            <div className="flex h-8 touch:h-10 min-w-0 items-center gap-1">
                <button
                    type="button"
                    className="icon-btn -ml-1 aria-disabled:opacity-40"
                    aria-label="Stop selecting"
                    title="Stop selecting (Esc)"
                    aria-disabled={!!busy || undefined}
                    onClick={() => !busy && stopPicking()}
                >
                    <X size={18} />
                </button>
                <p role="status" className="truncate text-title font-semibold tracking-tight tabular-nums">
                    {busy ? `${busy.doing} ${busy.done} of ${busy.all}` : `${n} selected`}
                </p>
            </div>
            <button
                ref={box}
                type="button"
                role="checkbox"
                aria-checked={all}
                aria-disabled={!!busy || !order.length || undefined}
                onClick={() => toggleAll(order)}
                className="-mx-1.5 flex h-8 touch:h-10 items-center gap-3.5 rounded-lg px-2.5 text-left text-sm hover:bg-hover aria-disabled:opacity-40"
            >
                <Tick on={all} /> Select all {order.length}
            </button>
        </>
    );
}

/** What can be done to the picked chats, below the list so that no row moves when it appears. */
export function PickActions({ order }: { order: Conversation[] }) {
    const source = useSource();
    const letterKeys = useUi((s) => s.letterKeys);
    const picking = usePicking();
    const picked = pickedOf(order, picking);
    const off = !picked.length || !!picking.busy;
    return (
        <div role="group" aria-label="Change the selected chats" className="border-t border-line p-2">
            {picking.busy && (
                <progress aria-hidden className="pick-progress mb-2" value={picking.busy.done} max={picking.busy.all} />
            )}
            <div className="grid grid-cols-2 gap-1.5">
                {bulkActions(source, picked).map((a) => (
                    <button
                        key={a.id}
                        type="button"
                        className="side-btn min-w-0 aria-disabled:opacity-40"
                        aria-disabled={off || undefined}
                        title={a.key && letterKeys ? `${a.label} (${a.key})` : undefined}
                        onClick={() => !off && a.run()}
                    >
                        <a.icon size={15} className="shrink-0 text-soft" />
                        <span className="truncate">{a.label}</span>
                    </button>
                ))}
            </div>
        </div>
    );
}
