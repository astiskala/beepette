// @vitest-environment happy-dom
import { expect, it } from "vitest";
import { layoutFor, LIST } from "./layout.ts";

it("always leaves the chat room for its name and account", () => {
    for (const width of [768, 769, 800, 1023, 1024, 1025, 1280, 1440, 1920]) {
        for (const wanted of [100, LIST.min, 312, LIST.max, 900]) {
            const l = layoutFor(width, wanted);
            expect(l.split).toBe(true);
            expect(l.list).toBeGreaterThanOrEqual(LIST.min);
            expect(l.list).toBeLessThanOrEqual(l.most);
            expect(width - 56 - l.list - (l.beside ? Math.max(288, l.thread) : 0)).toBeGreaterThanOrEqual(360);
            expect(l.thread).toBeLessThanOrEqual(400);
        }
    }
});

it("shows one thing at a time below the width where two fit", () => {
    expect(layoutFor(767, 312)).toMatchObject({ split: false, beside: false });
});

it("puts the details beside the chat only when all three fit", () => {
    expect(layoutFor(1024, 312).beside).toBe(true);
    expect(layoutFor(1024, 480).beside).toBe(false);
});
