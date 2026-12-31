/** @file Touches for the browser tests. */

import type { Locator, Page } from "@playwright/test";

/** A place on the screen, in pixels. */
interface Point {
    x: number;
    y: number;
}

/** A finger on the screen. */
interface Finger {
    down: (at: Point) => Promise<void>;
    move: (to: Point) => Promise<void>;
    up: () => Promise<void>;
}

/**
 * A finger in Chrome, the only browser that can be asked for real touches. It then also scrolls, selects and opens
 * menus by itself.
 */
async function real(page: Page): Promise<Finger> {
    const chrome = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", touchPoints: Point[]) =>
        chrome.send("Input.dispatchTouchEvent", { type, touchPoints }).then(() => undefined);
    return {
        down: (at) => touch("touchStart", [at]),
        move: (to) => touch("touchMove", [to]),
        up: () => touch("touchEnd", []),
    };
}

/** A finger in the other browsers, where the events it causes are made up. */
function made(page: Page): Finger {
    let last: Point = { x: 0, y: 0 };
    const send = (pointer: string, touch: string, { x, y }: Point) => {
        last = { x, y };
        return page.evaluate(
            ({ pointer, touch, x, y }) => {
                const page = window as unknown as { finger?: Element | null };
                // A touch belongs to what it began on, wherever it goes.
                if (pointer === "pointerdown") page.finger = document.elementFromPoint(x, y);
                const shared = { bubbles: true, cancelable: true };
                page.finger?.dispatchEvent(
                    new PointerEvent(pointer, {
                        ...shared,
                        pointerId: 7,
                        pointerType: "touch",
                        isPrimary: true,
                        clientX: x,
                        clientY: y,
                    }),
                );
                // Not every browser on a computer can make a TouchEvent.
                const touches = pointer === "pointerup" ? [] : [{ clientX: x, clientY: y }];
                page.finger?.dispatchEvent(Object.assign(new Event(touch, shared), { touches }));
            },
            { pointer, touch, x, y },
        );
    };
    return {
        down: (at) => send("pointerdown", "touchstart", at),
        move: (to) => send("pointermove", "touchmove", to),
        up: () => send("pointerup", "touchend", last),
    };
}

/** The most real finger that this browser allows. */
const fingerOn = (page: Page): Promise<Finger> =>
    page.context().browser()?.browserType().name() === "chromium" ? real(page) : Promise.resolve(made(page));

/** The middle of something on the page, once it is in view. */
async function middle(of: Locator): Promise<Point> {
    await of.scrollIntoViewIfNeeded();
    const box = await of.boundingBox();
    if (!box) throw new Error("There is nothing to touch");
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Pulls something with a finger and lets go. `meanwhile` runs before that. */
export async function pull(of: Locator, by: Partial<Point>, meanwhile?: () => Promise<void>): Promise<void> {
    const finger = await fingerOn(of.page());
    const from = await middle(of);
    await finger.down(from);
    const steps = 6;
    for (let i = 1; i <= steps; i++) {
        await finger.move({ x: from.x + ((by.x ?? 0) * i) / steps, y: from.y + ((by.y ?? 0) * i) / steps });
    }
    await meanwhile?.();
    // Letting go in full speed is a throw. Chrome then takes the next tap for a wish to stop the page moving.
    await of.page().waitForTimeout(100);
    await finger.move({ x: from.x + (by.x ?? 0), y: from.y + (by.y ?? 0) });
    await finger.up();
}

/** Holds a finger still until `until` is on screen, and only then lets go. */
export async function hold(of: Locator, until: Locator): Promise<void> {
    const finger = await fingerOn(of.page());
    await finger.down(await middle(of));
    await until.waitFor();
    await finger.up();
}
