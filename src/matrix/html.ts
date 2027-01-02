/**
 * @file Turns a message's HTML into plain data. The browser parses it into a detached document, where nothing runs or
 * loads, and only the tags listed here come through. The interface builds its own elements from the result.
 */

import type { Rich, RichTag } from "../domain/types.ts";

/** The elements that come through, with the formatting each stands for. Of any other, only the words do. */
const TAGS: Record<string, RichTag> = {
    b: "b",
    strong: "b",
    i: "i",
    em: "i",
    u: "u",
    ins: "u",
    s: "s",
    del: "s",
    strike: "s",
    code: "code",
    tt: "code",
    pre: "pre",
    blockquote: "quote",
    ul: "ul",
    ol: "ol",
    li: "li",
    p: "p",
    div: "p",
    tr: "p",
    h1: "h",
    h2: "h",
    h3: "h",
    h4: "h",
    h5: "h",
    h6: "h",
    br: "br",
    hr: "hr",
};
/** Their contents aren't text. The quoted message in a reply is shown by the reply itself. */
const DROPPED = new Set("script style template iframe object embed noscript title svg math mx-reply head".split(" "));
/** The longest HTML to read, in characters. Anything longer is shown as its plain words. */
const LONGEST = 100_000;
/** How many elements deep to read. What lies deeper comes through as words. */
const DEEPEST = 30;

/** The person that an address names, or nobody if it can't be read. */
function personIn(address: string): { person?: string } {
    try {
        return { person: decodeURIComponent(address) };
    } catch {
        return {};
    }
}

/** Turns a link into a mention, a web link or just its words, by where it leads. */
function linkOf(el: Element, children: Rich[]): Rich[] {
    const href = el.getAttribute("href") ?? "";
    const person = /^https:\/\/matrix\.to\/#\/((?:%40|@)[^/?]+)/i.exec(href)?.[1];
    if (person) return [{ tag: "mention", ...personIn(person), children }];
    return /^(?:https?:\/\/|mailto:)/i.test(href) && URL.canParse(href) ? [{ tag: "a", href, children }] : children;
}

/** The words in a text node. Only where spaces count do they all stay. */
function wordsOf(node: Node, exact: boolean): Rich[] {
    const text = node.textContent ?? "";
    const shown = exact ? text : text.replaceAll(/[ \t\r\n]+/g, " ");
    return shown ? [shown] : [];
}

/** Reads a node and everything in it, and leaves out whatever isn't known to be safe. */
function read(node: Node, depth: number, exact: boolean): Rich[] {
    if (node.nodeType === Node.TEXT_NODE) return wordsOf(node, exact);
    if (!(node instanceof Element)) return [];
    const name = node.localName;
    // The bridge repeats the sender's name in front of the words, for apps that don't show it.
    if (DROPPED.has(name) || node.hasAttribute("data-mx-profile-fallback")) return [];
    if (name === "img") return [node.getAttribute("alt") ?? node.getAttribute("title") ?? ""].filter(Boolean);
    if (depth > DEEPEST) return node.textContent ? [node.textContent] : [];
    const inside = exact || name === "pre";
    const children = [...node.childNodes].flatMap((n) => read(n, depth + 1, inside));
    if (name === "a") return linkOf(node, children);
    if (name === "span" && node.hasAttribute("data-mx-spoiler")) return [{ tag: "spoiler", children }];
    // A code block is one thing here, not a block holding inline code.
    const tag = exact && name === "code" ? undefined : TAGS[name];
    return tag ? [{ tag, children }] : children;
}

const BLOCKS = new Set<RichTag>(["p", "h", "pre", "quote", "ul", "ol", "li", "hr"]);
/** Whether a part takes up lines of its own. */
const isBlock = (n: Rich | undefined) => typeof n === "object" && BLOCKS.has(n.tag);

/** Spaces between blocks come from how the HTML was laid out, not from the message. */
const tidy = (nodes: Rich[]): Rich[] =>
    nodes
        .filter((n, i) => n !== " " || !(isBlock(nodes[i - 1]) || isBlock(nodes[i + 1])))
        .map((n) => (typeof n === "string" || n.tag === "pre" ? n : { ...n, children: tidy(n.children) }));

/** Reads a message's HTML as formatted text. Undefined if it is too long to read. */
export function richFrom(html: string): Rich[] | undefined {
    if (html.length > LONGEST) return undefined;
    const doc = new DOMParser().parseFromString(html, "text/html");
    return tidy([...doc.body.childNodes].flatMap((n) => read(n, 0, false)));
}
