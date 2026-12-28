import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

/** The parts of a long page, for a list beside it that leads to them. */
interface Sections {
    /** Goes on what scrolls. Each part in it carries its name as `data-section`. */
    box: RefObject<HTMLDivElement | null>;
    /** The part that the person is at. */
    now: string | undefined;
    onScroll: () => void;
    /** Goes to a part, and unfolds it if it is folded. */
    go: (name: string) => void;
}

/** Follows which part of a long page is being read, starting at the one called `start` if there is one. */
export function useSections(first: string, start: string | undefined): Sections {
    const box = useRef<HTMLDivElement>(null);
    const [now, setNow] = useState(start ?? first);
    /** Where the page was put for a part. The last parts can't reach the top, so the place alone wouldn't tell. */
    const put = useRef<number>(undefined);
    const find = (name: string) => box.current?.querySelector<HTMLElement>(`[data-section="${CSS.escape(name)}"]`);
    const show = useCallback((name: string) => {
        find(name)?.scrollIntoView({ block: "start" });
        put.current = box.current?.scrollTop;
        setNow(name);
    }, []);
    useEffect(() => {
        if (!start) return;
        // Once the dialog is open and has given out the focus, which only brings one line into view.
        const frame = requestAnimationFrame(() => show(start));
        return () => cancelAnimationFrame(frame);
    }, [start, show]);
    const onScroll = () => {
        const el = box.current;
        if (!el || el.scrollTop === put.current) return;
        put.current = undefined;
        // From the top edge at the start to the bottom edge at the end, so that every part gets its turn.
        const { top, height } = el.getBoundingClientRect();
        const line = top + (height * el.scrollTop) / Math.max(1, el.scrollHeight - el.clientHeight);
        const passed = [...el.querySelectorAll<HTMLElement>("[data-section]")].filter(
            (x) => x.getBoundingClientRect().top <= line,
        );
        setNow(passed.at(-1)?.dataset.section ?? first);
    };
    const go = (name: string) => {
        const el = find(name);
        el?.focus({ preventScroll: true });
        const folded = el?.querySelector<HTMLDetailsElement>(":scope > details:not([open])");
        if (!folded) {
            show(name);
            return;
        }
        // What it holds is only drawn once it is open.
        folded.addEventListener("toggle", () => requestAnimationFrame(() => show(name)), { once: true });
        folded.open = true;
    };
    return { box, now, onScroll, go };
}
