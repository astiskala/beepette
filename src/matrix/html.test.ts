// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { richFrom } from "./html.ts";

describe("reading a message's HTML", () => {
    it("keeps formatting it knows and the words of what it doesn't", () => {
        expect(richFrom("<p>a <strong>b</strong><font>c</font></p>")).toEqual([
            { tag: "p", children: ["a ", { tag: "b", children: ["b"] }, "c"] },
        ]);
    });
    it("drops scripts, styles, objects, quotes of replies and the bridge's copy of a name", () => {
        const html =
            "<script>x</script><style>x</style><object>x</object><mx-reply>x</mx-reply>" +
            "<strong data-mx-profile-fallback>Ann: </strong>ok";
        expect(richFrom(html)).toEqual(["ok"]);
    });
    it("keeps only links that lead to a page or an address, and names people instead of linking them", () => {
        const link = (href: string) => richFrom(`<a href="${href}">x</a>`);
        for (const bad of ["javascript:alert(1)", "data:text/html,x", "//evil.example", "http://", " java\nscript:x"]) {
            expect(link(bad)).toEqual(["x"]);
        }
        for (const good of ["https://a.example/", "mailto:a@b.example"]) {
            expect(link(good)).toEqual([{ tag: "a", href: good, children: ["x"] }]);
        }
        expect(link("https://matrix.to/#/@a:b")).toEqual([{ tag: "mention", person: "@a:b", children: ["x"] }]);
        expect(link("https://matrix.to/#/%40a%3Ab?via=x")).toEqual([
            { tag: "mention", person: "@a:b", children: ["x"] },
        ]);
        expect(link("https://matrix.to/#/%40%ff")).toEqual([{ tag: "mention", children: ["x"] }]);
    });
    it("shows a picture's description, never the picture", () => {
        expect(richFrom('<img src="https://track.example/x" alt="cat"><img src="x">')).toEqual(["cat"]);
    });
    it("hides spoilers and keeps code as typed", () => {
        expect(richFrom("<span data-mx-spoiler>end</span>")).toEqual([{ tag: "spoiler", children: ["end"] }]);
        expect(richFrom("<pre><code>a\n  b</code></pre>")).toEqual([{ tag: "pre", children: ["a\n  b"] }]);
    });
    it("ignores space between blocks", () => {
        expect(richFrom("<ul>\n <li>a</li>\n <li>b</li>\n</ul>\n")).toEqual([
            {
                tag: "ul",
                children: [
                    { tag: "li", children: ["a"] },
                    { tag: "li", children: ["b"] },
                ],
            },
        ]);
    });
    it("gives up on formatting that is too long, and flattens what is too deep", () => {
        expect(richFrom("x".repeat(100_001))).toBeUndefined();
        const deep = JSON.stringify(richFrom(`${"<b>".repeat(500)}deep${"</b>".repeat(500)}`));
        expect(deep).toContain("deep");
        expect(deep.split('"tag"').length).toBeLessThan(40);
    });
});
