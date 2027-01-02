/**
 * @file Formatted text: reads it from the markers people type, and writes it as HTML, plain words or markers again.
 * Reading is deliberately cautious: a marker counts only at the edge of a word, and a list needs two lines, so ordinary
 * text and arithmetic stay as written.
 */

import { escapeRegExp } from "es-toolkit";
import type { Person, Rich, RichTag } from "./types.ts";

/** Markers within a line, with the formatting each stands for. The first that matches at a place wins. */
const INLINE: [RegExp, RichTag | "link" | "url"][] = [
    [/`([^`\n]+)`/u, "code"],
    [/\[([^[\]\n]+)\]\((https?:\/\/[^\s()]+)\)/u, "link"],
    [/https?:\/\/\S+/u, "url"],
    [/(?<![\p{L}\p{N}\\/*])\*\*(?=[^\s*])(.+?)(?<=[^\s*])\*\*(?![\p{L}\p{N}\\/*])/u, "b"],
    [/(?<![\p{L}\p{N}\\/~])~~(?=[^\s~])(.+?)(?<=[^\s~])~~(?![\p{L}\p{N}\\/~])/u, "s"],
    [/(?<![\p{L}\p{N}\\/|])\|\|(?=[^\s|])(.+?)(?<=[^\s|])\|\|(?![\p{L}\p{N}\\/|])/u, "spoiler"],
    [/(?<![\p{L}\p{N}\\/*])\*(?=[^\s*])([^*\n]+)(?<=[^\s*])\*(?![\p{L}\p{N}\\/*])/u, "i"],
    [/(?<![\p{L}\p{N}\\/_])_(?=[^\s_])([^_\n]+)(?<=[^\s_])_(?![\p{L}\p{N}\\/_])/u, "i"],
];

/** Which formatting the network takes, and whom the text may mention. */
interface Allows {
    (tag: RichTag): boolean;
    people: { person: Person; test: RegExp }[];
}

/** Finds the people picked while typing. A name that stands for two of them names nobody, rather than the wrong one. */
const finders = (people: Person[]): Allows["people"] =>
    people
        .filter((p) => people.every((x) => x.name !== p.name || x.id === p.id))
        .toSorted((a, b) => b.name.length - a.name.length)
        .map((person) => ({
            person,
            test: new RegExp(`(?<![\\p{L}\\p{N}])@${escapeRegExp(person.name)}(?![\\p{L}\\p{N}])`, "u"),
        }));

/** Something found in a line: where it starts, how much of the text it takes up, and what it stands for. */
interface Find {
    at: number;
    length: number;
    node: Rich;
}

/** Finds the first mention in a line. */
function firstMention(text: string, people: Allows["people"]): Find | undefined {
    let first: Find | undefined;
    for (const { person, test } of people) {
        const m = test.exec(text);
        if (m && (!first || m.index < first.at)) {
            first = {
                at: m.index,
                length: m[0].length,
                node: { tag: "mention", person: person.id, children: [m[0]] },
            };
        }
    }
    return first;
}

/** Turns what one of the markers matched into formatting, and reads on between them. An address stays as it is. */
function formatted(m: RegExpExecArray, kind: RichTag | "link" | "url", allows: Allows): Rich {
    if (kind === "url") return m[0];
    const inner = m[1] ?? "";
    if (kind === "code") return { tag: kind, children: [inner] };
    const children = inline(inner, allows);
    return kind === "link" ? { tag: "a", ...(m[2] ? { href: m[2] } : {}), children } : { tag: kind, children };
}

/** Finds the formatting in one line of typed text, starting with whatever comes first. */
function inline(text: string, allows: Allows): Rich[] {
    let first = firstMention(text, allows.people);
    for (const [re, kind] of INLINE) {
        const m = re.exec(text);
        if (!m || (first && m.index >= first.at)) continue;
        const tag = kind === "link" ? "a" : kind;
        if (tag !== "url" && !allows(tag)) continue;
        first = { at: m.index, length: m[0].length, node: formatted(m, kind, allows) };
    }
    if (!first) return text ? [text] : [];
    const before = text.slice(0, first.at);
    return [...(before ? [before] : []), first.node, ...inline(text.slice(first.at + first.length), allows)];
}

/** Formats several lines, with line breaks between them. */
const joined = (lines: string[], allows: Allows): Rich[] =>
    lines.flatMap((l, i): Rich[] => [...(i ? [{ tag: "br" as const, children: [] }] : []), ...inline(l, allows)]);

/** Formatting that takes up whole lines. */
interface Block {
    tag: RichTag;
    test: RegExp;
    least: number;
    children: (lines: string[], allows: Allows) => Rich[];
}
/** Formats each line as an item of a list. */
const items = (lines: string[], allows: Allows): Rich[] =>
    lines.map((l) => ({ tag: "li" as const, children: inline(l, allows) }));
/** The kinds of block people can type, apart from code between ``` lines. */
const BLOCKS: Block[] = [
    { tag: "quote", test: /^> ?(.*)$/, least: 1, children: joined },
    { tag: "ul", test: /^[-*] (.+)$/, least: 2, children: items },
    { tag: "ol", test: /^\d{1,3}[.)] (.+)$/, least: 2, children: items },
];

/** A run of lines that belong to one block, without their markers. */
function runAt(lines: string[], i: number, b: Block): string[] {
    const run: string[] = [];
    for (let m; (m = b.test.exec(lines[i + run.length] ?? ""));) run.push(m[1] ?? "");
    // A list that starts elsewhere would be renumbered, so it stays as typed.
    if (b.tag === "ol" && !/^1[.)]/.test(lines[i] ?? "")) return [];
    return run.length >= b.least ? run : [];
}

/**
 * Reads the formatting in a typed text, as far as the network allows it. Returns undefined when nothing in it is
 * formatting, so it can go out as plain text.
 */
export function parseMarkers(
    text: string,
    allowed: readonly RichTag[] | undefined,
    people: Person[] = [],
): Rich[] | undefined {
    const allows: Allows = Object.assign((t: RichTag) => t === "li" || (allowed?.includes(t) ?? false), {
        people: allowed?.includes("mention") ? finders(people) : [],
    });
    const lines = text.split("\n");
    const out: Rich[] = [];
    let plain: string[] = [];
    const flush = () => {
        if (plain.length) out.push({ tag: "p", children: joined(plain, allows) });
        plain = [];
    };
    for (let i = 0; i < lines.length;) {
        const end = lines[i]?.startsWith("```") && allows("pre") ? lines.indexOf("```", i + 1) : -1;
        if (end > i) {
            flush();
            out.push({ tag: "pre", children: [lines.slice(i + 1, end).join("\n")] });
            i = end + 1;
            continue;
        }
        const block = BLOCKS.find((b) => allows(b.tag) && runAt(lines, i, b).length);
        if (block) {
            flush();
            const run = runAt(lines, i, block);
            out.push({ tag: block.tag, children: block.children(run, allows) });
            i += run.length;
        } else plain.push(lines[i++] ?? "");
    }
    flush();
    return isPlain(out) ? undefined : out;
}

/** True when the text would lose nothing without its formatting. */
export const isPlain = (nodes: Rich[]): boolean =>
    nodes.every((n) => typeof n === "string" || ((n.tag === "br" || n.tag === "p") && isPlain(n.children)));

/** Makes text safe to put in HTML. */
const escape = (s: string) =>
    s.replaceAll(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c);
/** The HTML element for formatting that goes by another name here. */
const HTML: Partial<Record<RichTag, string>> = { b: "strong", i: "em", s: "del", quote: "blockquote" };

/** Writes formatted text as HTML. Only for text the person wrote here, on its way out. */
export function toHtml(nodes: Rich[]): string {
    return nodes
        .map((n) => {
            if (typeof n === "string") return escape(n);
            const inner = toHtml(n.children);
            if (n.tag === "br") return "<br>";
            if (n.tag === "pre") return `<pre><code>${inner}</code></pre>`;
            if (n.tag === "a") return `<a href="${escape(n.href ?? "")}">${inner}</a>`;
            if (n.tag === "spoiler") return `<span data-mx-spoiler>${inner}</span>`;
            const tag = HTML[n.tag] ?? n.tag;
            return `<${tag}>${inner}</${tag}>`;
        })
        .join("");
}

/** Formatting that starts on a line of its own. */
const BLOCK = new Set<RichTag>(["p", "h", "pre", "quote", "ul", "ol", "li", "hr"]);

/** Writes formatted text out as a string, numbering list items and keeping blocks on lines of their own. */
function write(nodes: Rich[], one: (n: Exclude<Rich, string>, inner: string, i: number) => string): string {
    let out = "";
    let number = 0;
    let afterBlock = false;
    for (const n of nodes) {
        const block = typeof n !== "string" && BLOCK.has(n.tag);
        if (out && (block || afterBlock) && !out.endsWith("\n")) out += "\n";
        out += typeof n === "string" ? n : one(n, write(n.children, one), number++);
        afterBlock = block;
    }
    return out;
}

/** The words alone, for search and copying. */
export const plainText = (nodes: Rich[], spoiler?: string): string =>
    write(nodes, (n, inner) => {
        if (n.tag === "spoiler" && spoiler) return spoiler;
        if (n.tag === "br") return "\n";
        return n.tag === "li" ? `• ${inner}` : inner;
    }).trim();

/** Whether any part of a text is covered as a spoiler. */
export const holdsSpoiler = (nodes: Rich[]): boolean =>
    nodes.some((n) => typeof n !== "string" && (n.tag === "spoiler" || holdsSpoiler(n.children)));

/** The words for places where a spoiler can't be uncovered, such as previews and notifications. */
export const openText = (text: string, rich: Rich[] | undefined): string =>
    rich && holdsSpoiler(rich) ? plainText(rich, "(spoiler)") : text;

/** The marker to put on both sides of the words. */
const MARK: Partial<Record<RichTag, string>> = { b: "**", i: "*", s: "~~", code: "`", spoiler: "||" };

/** Writes a link with its words, or only its address if those are the same. */
const linkAsTyped = (words: string, href: string | undefined): string =>
    href && href !== words ? `[${words}](${href})` : words;

/** Turns formatted text back into what a person would type, so editing keeps the formatting. */
export function toMarkers(nodes: Rich[], ordered = false): string {
    return write(nodes, (n, inner, i) => {
        const mark = MARK[n.tag];
        if (mark) return `${mark}${inner}${mark}`;
        if (n.tag === "br") return "\n";
        if (n.tag === "mention") return n.person && !inner.startsWith("@") ? `@${inner}` : inner;
        if (n.tag === "pre") return `\`\`\`\n${inner}\n\`\`\``;
        if (n.tag === "quote") return inner.replaceAll(/^/gm, "> ");
        if (n.tag === "a") return linkAsTyped(inner, n.href);
        if (n.tag === "li") return ordered ? `${i + 1}. ${inner}` : `- ${inner}`;
        return n.tag === "ol" ? toMarkers(n.children, true) : inner;
    }).trim();
}
