/**
 * @file How the page looks and moves, going by the person's display settings and those of their device. The page carries
 * the outcome on its root element, and app.css does the rest.
 */

import { LIST } from "./layout.ts";
import { useUi, type UiState } from "./state.ts";

/** The display settings. Resetting them leaves all others alone. */
type Look = Pick<UiState, "theme" | "textSize" | "density" | "listWidth" | "motion" | "contrast">;

/** How Beepette looks to someone who never changed anything. */
export const USUAL: Look = {
    theme: "system",
    textSize: "usual",
    density: "comfortable",
    listWidth: LIST.usual,
    motion: "system",
    contrast: "system",
};

const less = matchMedia("(prefers-reduced-motion: reduce)");
const more = matchMedia("(prefers-contrast: more)");

/** Whether nothing should move that needn't. */
export const wantsLessMotion = (motion: Look["motion"]): boolean => motion === "less" || less.matches;

/** Puts the settings on the page. */
function show(): void {
    const { theme, textSize, density, motion, contrast } = useUi.getState();
    const on = document.documentElement.dataset;
    if (theme === "system") delete on.theme;
    else on.theme = theme;
    on.size = textSize;
    on.density = density;
    on.motion = wantsLessMotion(motion) ? "less" : "";
    on.contrast = contrast === "more" || more.matches ? "more" : "";
}

/** Keeps the page as the person wants it. It starts before anything is drawn, so nothing changes its looks on the way. */
export function fitLook(): void {
    show();
    useUi.subscribe(show);
    less.addEventListener("change", show);
    more.addEventListener("change", show);
}
