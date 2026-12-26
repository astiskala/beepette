import { useEffect, useState, type RefObject } from "react";

/** True from the moment the element comes near the screen. */
export function useSeen(ref: RefObject<Element | null>): boolean {
    const [seen, setSeen] = useState(false);
    useEffect(() => {
        const el = ref.current;
        if (!el || seen) return;
        const watch = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && setSeen(true), {
            rootMargin: "400px",
        });
        watch.observe(el);
        return () => watch.disconnect();
    }, [ref, seen]);
    return seen;
}
