import { expect, test } from "vitest";
import { FIT, MOST, moveBy, zoomBy } from "./zoom.ts";

const size = { stage: { width: 1000, height: 800 }, picture: { width: 800, height: 600 } };

test("zooms in on the point, so what is under it stays there", () => {
    const at = { x: 200, y: -100 };
    const zoomed = zoomBy(FIT, 2, at, size);
    expect(zoomed).toEqual({ scale: 2, x: -200, y: 100 });
    // The part of the picture under the point, before and after.
    expect((at.x - zoomed.x) / zoomed.scale).toBe(200);
});

test("never shows less than the whole photo, or more than the most it can enlarge", () => {
    expect(zoomBy({ scale: 2, x: 90, y: 90 }, 0.1, { x: 5, y: 5 }, size)).toEqual(FIT);
    expect(zoomBy(FIT, 1000, { x: 0, y: 0 }, size).scale).toBe(MOST);
});

test("can't be moved out of sight", () => {
    const zoomed = { scale: 2, x: 0, y: 0 };
    // At twice its size the photo is 1600 by 1200, which leaves 300 and 200 to each side.
    expect(moveBy(zoomed, { x: 5000, y: -5000 }, size)).toEqual({ scale: 2, x: 300, y: -200 });
    expect(moveBy(zoomed, { x: -10, y: 20 }, size)).toEqual({ scale: 2, x: -10, y: 20 });
    expect(moveBy(FIT, { x: 50, y: 50 }, size)).toEqual(FIT);
});
