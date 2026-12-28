import { useEffect, useRef, useState } from "react";
import { Health } from "./Health.tsx";
import { Fold } from "./SettingParts.tsx";
import { useUi } from "./state.ts";

/**
 * The part of the settings that helps when something is wrong. It starts closed, because nothing in it is a choice, and
 * open for someone who was sent here. How everything is doing is only looked up while it is open.
 */
export function Troubleshooting() {
    const wanted = useUi((s) => s.settingsAt === "troubleshooting");
    const [open, setOpen] = useState(wanted);
    const box = useRef<HTMLDetailsElement>(null);
    useEffect(() => {
        if (!wanted) return;
        // Once the dialog is open and has given out the focus, which only brings the first line into view.
        const frame = requestAnimationFrame(() => box.current?.scrollIntoView({ block: "start" }));
        return () => cancelAnimationFrame(frame);
    }, [wanted]);
    return (
        <section aria-label="Troubleshooting" className="mt-5">
            <details ref={box} open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
                <Fold first={wanted}>Troubleshooting</Fold>
                {open && <Health />}
            </details>
        </section>
    );
}
