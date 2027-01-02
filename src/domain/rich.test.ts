import { expect, test } from "vitest";
import { parseMarkers, plainText, toHtml, toMarkers } from "./rich.ts";
import type { RichTag } from "./types.ts";

const ALL: RichTag[] = ["b", "i", "s", "code", "pre", "quote", "ul", "ol", "a"];
const html = (text: string, allowed = ALL) => {
    const rich = parseMarkers(text, allowed);
    return rich && toHtml(rich);
};

test("reads the usual markers", () => {
    expect(html("**bold** and *soft* or _soft_, ~~gone~~ `x*y*z`")).toBe(
        "<p><strong>bold</strong> and <em>soft</em> or <em>soft</em>, <del>gone</del> <code>x*y*z</code></p>",
    );
    expect(html("**a *b* c**")).toBe("<p><strong>a <em>b</em> c</strong></p>");
    expect(html("Look:\n- one\n- **two**\nDone")).toBe(
        "<p>Look:</p><ul><li>one</li><li><strong>two</strong></li></ul><p>Done</p>",
    );
    expect(html("1. a\n2. b")).toBe("<ol><li>a</li><li>b</li></ol>");
    expect(html("> quoted\n> more\nanswer")).toBe("<blockquote>quoted<br>more</blockquote><p>answer</p>");
    expect(html("```\n<b> **x**\n```")).toBe("<pre><code>&lt;b&gt; **x**</code></pre>");
    expect(html("[here](https://example.org/a?b=1&c=2)")).toBe(
        '<p><a href="https://example.org/a?b=1&amp;c=2">here</a></p>',
    );
});

test.each([
    "2*3*4 = 24",
    "a * b * c",
    "snake_case_name and __init__",
    "¯\\_(ツ)_/¯",
    "https://example.org/_a_/*b*",
    "- just one dash",
    "2024. What a year\n2025. Another",
    "``` not closed",
    "**",
    "5 > 3",
])("leaves ordinary text alone: %s", (text) => expect(html(text)).toBeUndefined());

test("offers only what the network supports", () => {
    expect(html("**a** *b*", ["i"])).toBe("<p>**a** <em>b</em></p>");
    expect(html("**a**", [])).toBeUndefined();
    expect(parseMarkers("**a**", undefined)).toBeUndefined();
});

test("never lets typed text become HTML", () =>
    expect(html('**<img src=x onerror="a">**')).toBe(
        "<p><strong>&lt;img src=x onerror=&quot;a&quot;&gt;</strong></p>",
    ));

test.each([
    "**bold** and *soft*, ~~gone~~ `code`",
    "Look:\n- one\n- **two**\nDone",
    "1. a\n2. b",
    "> quoted\n> more\nanswer",
    "```\nx\n  y\n```",
    "[here](https://example.org)",
    "one\n\n**two**",
])("editing gets back what was typed: %s", (text) => expect(toMarkers(parseMarkers(text, ALL)!)).toBe(text));

test("gives the words alone", () =>
    expect(plainText(parseMarkers("Look:\n- one\n- **two**\nDone", ALL)!)).toBe("Look:\n• one\n• two\nDone"));

test("stays fast on hostile input", () => {
    // The best of three, as a busy computer can hold up any one of them.
    const times = [1, 2, 3].map(() => {
        const start = performance.now();
        for (const s of ["*a ", "**a ", "[a](", "_a ", "`", "||a "]) parseMarkers(s.repeat(5000), [...ALL, "spoiler"]);
        parseMarkers("[".repeat(100_000), ALL);
        return performance.now() - start;
    });
    expect(Math.min(...times)).toBeLessThan(1000);
});

test("hides what is between two pairs of bars, where the network can", () => {
    const words = "It was ||the *butler*||, a || b || c";
    const rich = parseMarkers(words, ["spoiler", "i"]);
    expect(toHtml(rich ?? [])).toBe("<p>It was <span data-mx-spoiler>the <em>butler</em></span>, a || b || c</p>");
    // An edit must not uncover it.
    expect(toMarkers(rich ?? [])).toBe(words);
    expect(parseMarkers(words, ["i"])?.flatMap((n) => (typeof n === "string" ? [] : n.children))).toContain(
        "It was ||the ",
    );
});
