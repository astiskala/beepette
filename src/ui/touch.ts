/** @file Tells whether the person uses their fingers, and on how large a screen. */

import { useCallback, useMemo, useSyncExternalStore } from "react";

/**
 * The same questions as the `touch:` and `phone:` variants in app.css. They ask for the main way of pointing, so a laptop
 * with a touchscreen, or a small window on a computer, stays as it is.
 */
const TOUCH = "(pointer: coarse)";
const PHONE = `${TOUCH} and (width < 48rem)`;

/** Whether a media query holds, kept up to date. */
function useMedia(query: string): boolean {
    const media = useMemo(() => matchMedia(query), [query]);
    return useSyncExternalStore(
        useCallback(
            (changed: () => void) => {
                media.addEventListener("change", changed);
                return () => media.removeEventListener("change", changed);
            },
            [media],
        ),
        () => media.matches,
    );
}

/** Whether the person mainly uses their fingers, on a phone or a tablet. */
export const useTouch = (): boolean => useMedia(TOUCH);

/** Whether that is on a screen with room for either the list or the chat. */
export const usePhone = (): boolean => useMedia(PHONE);

/** A short buzz to confirm something under the finger. Safari has none. */
export const buzz = (): void => {
    if ("vibrate" in navigator) navigator.vibrate(10);
};
