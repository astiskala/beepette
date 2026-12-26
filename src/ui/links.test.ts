import { expect, it } from "vitest";
import { linksIn } from "./links.ts";

const found = (text: string) => linksIn(text).map((l) => l.url);

it("finds web addresses, and leaves out the punctuation around them", () => {
    expect(found("See https://example.com/a, then (http://example.org/b).")).toEqual([
        "https://example.com/a",
        "http://example.org/b",
    ]);
    expect(found("https://example.org/wiki/Bee_(insect)")).toEqual(["https://example.org/wiki/Bee_(insect)"]);
    expect(found("“https://example.com/x?y=1&z=2#part”")).toEqual(["https://example.com/x?y=1&z=2#part"]);
    expect(found("http://localhost:5180/")).toEqual(["http://localhost:5180/"]);
});

it("takes nothing else for a link", () => {
    expect(found("example.com, me@example.com, ftp://example.com, mailto:me@example.com, //example.com")).toEqual([]);
    expect(found("javascript:alert(1) and data:text/html,hi")).toEqual([]);
});

it("says where each one is", () => {
    const text = "Look: https://example.com/a!";
    expect(linksIn(text).map((l) => text.slice(l.from, l.to))).toEqual(["https://example.com/a"]);
});

it("stays fast on hostile input", () => {
    // The best of three, as a busy computer can hold up any one of them.
    const times = [1, 2, 3].map(() => {
        const start = performance.now();
        for (const s of ["http://", "http://a@", "http://a(", "(((", "////"]) linksIn(s.repeat(5000));
        return performance.now() - start;
    });
    expect(Math.min(...times)).toBeLessThan(1000);
});
