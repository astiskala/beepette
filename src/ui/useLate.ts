import { useEffect, useState } from "react";

/** How many milliseconds something may take before it needs a sign. */
const PATIENCE = 500;

/** Whether something has been going on for a while. A moment doesn't count, so that nothing flashes. */
export function useLate(on: boolean): boolean {
    const [late, setLate] = useState(false);
    useEffect(() => {
        if (!on) return;
        const timer = setTimeout(() => setLate(true), PATIENCE);
        return () => {
            clearTimeout(timer);
            setLate(false);
        };
    }, [on]);
    return on && late;
}
