/** @file What differs between the browsers that the tests run in. */

import type { Page } from "@playwright/test";

/** Presses Cmd on a Mac and Ctrl elsewhere. Safari's engine says it is on a Mac wherever it runs. */
export const command = (page: Page, key: string): Promise<void> =>
    page.keyboard.press(
        `${page.context().browser()?.browserType().name() === "webkit" ? "Meta" : "ControlOrMeta"}+${key}`,
    );

/** Safari's engine calls it an error when it skips a page setting that only Chrome on Android uses. */
export const isNoise = (problem: string): boolean =>
    problem.startsWith('Viewport argument key "interactive-widget" not recognized');
