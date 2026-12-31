/** @file What differs between the browsers that the tests run in. */

import type { Page } from "@playwright/test";

/** Cmd on a Mac and Ctrl elsewhere. Safari's engine says it is on a Mac wherever it runs. */
export const mod = (page: Page): "Meta" | "ControlOrMeta" =>
    page.context().browser()?.browserType().name() === "webkit" ? "Meta" : "ControlOrMeta";

/** Presses a key with Cmd or Ctrl. */
export const command = (page: Page, key: string): Promise<void> => page.keyboard.press(`${mod(page)}+${key}`);

/** Waits until what just appeared is in its place, before something is measured. */
export const settled = (page: Page): Promise<void> =>
    page.evaluate(async () => {
        const moving = document
            .getAnimations()
            .filter((a) => a.effect?.getComputedTiming().iterations !== Number.POSITIVE_INFINITY);
        await Promise.allSettled(moving.map((a) => a.finished));
    });

/** Safari's engine calls it an error when it skips a page setting that only Chrome on Android uses. */
export const isNoise = (problem: string): boolean =>
    problem.startsWith('Viewport argument key "interactive-widget" not recognized');
