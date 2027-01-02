import { expect, it } from "vitest";
import { elsewhere, linksIn } from "./links.ts";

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

it.each([
    ["https://bank.example", "https://evil.example/x"],
    ["bank.example", "https://evil.example"],
    ["Visit https://bank.example/login now", "https://evil.example"],
    ["Sign in (bank.example)", "https://evil.example"],
    ["https://bank.example@evil.example", "https://evil.example"],
    ["b\u200Bank.exam\u00ADple", "https://evil.example"],
    ["ｂａｎｋ．example", "https://evil.example"],
    ["bаnk.example", "https://bank.example"],
    ["10.0.0.1", "https://evil.example"],
    ["bank.example", "https://bank.example:8443"],
])("notices that %s doesn't name where %s leads", (words, address) => {
    expect(elsewhere(words, address)).toBe(new URL(address).host);
});

it.each([
    ["here", "https://example.com"],
    ["v1.2, e.g. the new one...", "https://example.com"],
    ["www.example.com", "https://example.com/a"],
    ["See https://example.com/a?to=https://other.example", "https://www.example.com/a"],
    ["example.com/file.pdf", "https://example.com/file.pdf"],
    ["bank.example", "mailto:me@example.com"],
])("has nothing to say about %s on a link to %s", (words, address) => {
    expect(elsewhere(words, address)).toBeUndefined();
});

it("stays fast on hostile input", () => {
    // The best of three, as a busy computer can hold up any one of them.
    const times = [1, 2, 3].map(() => {
        const start = performance.now();
        for (const s of ["http://", "http://a@", "http://a(", "(((", "////"]) linksIn(s.repeat(5000));
        for (const s of ["a", "a.", "a.1", "1.", "-.", "a/"]) elsewhere(s.repeat(30_000), "https://example.com");
        return performance.now() - start;
    });
    expect(Math.min(...times)).toBeLessThan(1000);
});
