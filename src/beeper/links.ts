/** @file Reads the previews of links that come with a message (MSC4095 under Beeper's name). */

import { linksIn } from "../domain/shared.ts";
import type { Body, LinkInfo } from "../domain/types.ts";
import { obj, str, type Json } from "./formats.ts";

/** The most link previews to show for one message. */
const MOST = 3;
/** The most characters to show of a title or description. */
const LONGEST = 300;
/** Where a message holds its link previews. */
const PREVIEWS = "com.beeper.linkpreviews";

/** The link previews that came with a message, still unchecked. */
const previewsOf = (content: Json): Json[] => {
    const list = content[PREVIEWS];
    return Array.isArray(list) ? list.map(obj) : [];
};

/** The part of a message that says where a link's picture is, in the form a file has. */
export function linkPicture(content: Json, index: number): Json {
    const preview = previewsOf(content)[index] ?? {};
    const locked = preview["beeper:image:encryption"];
    const info = { mimetype: preview["og:image:type"] };
    return { info, ...(locked === undefined ? { url: preview["og:image"] } : { file: locked }) };
}

/** Trims a title or description that a website wrote, and limits its length. */
const cut = (v: unknown): string => (str(v) ?? "").trim().slice(0, LONGEST);

/** An address in the one form the browser gives it. Some networks leave out how it starts. */
function addressOf(words: string): string | undefined {
    const href = /^[a-z][a-z\d+.-]*:/i.test(words) ? words : `https://${words}`;
    return /^https?:\/\//i.test(href) && URL.canParse(href) ? new URL(href).href : undefined;
}

/** Anything but a letter or a digit. */
const SIGN = /[^\p{L}\p{N}]/u;

/** Takes brackets and full stops off. It goes over each word once, since anyone can send a very long one. */
function bare(word: string): string {
    const signs = Array.from(word, (c) => SIGN.test(c));
    const letters = Array.from(word);
    const first = signs.indexOf(false);
    const last = letters.findLastIndex((c, i) => !signs[i] || c === "/");
    return first < 0 ? "" : letters.slice(first, last + 1).join("");
}

/** No address anyone shares is longer. */
const LONGEST_ADDRESS = 2048;

/** Every whole address in the words. A part of one can name a different site. */
function addressesIn(words: string, body: Body): Set<string> {
    const written = words
        .split(/\s+/)
        .filter((w) => w.includes(".") && w.length <= LONGEST_ADDRESS)
        .flatMap((w) => [w, bare(w)]);
    return new Set([...linksIn(body), ...written].flatMap((w) => (w.includes(".") ? (addressOf(w) ?? []) : [])));
}

/**
 * The link previews to show under a message. Only for addresses the message itself holds. Otherwise a sender could show
 * one site and link to another.
 */
export function linkInfos(content: Json, body: Body): LinkInfo[] {
    const words = "text" in body ? (body.text ?? "") : "caption" in body ? (body.caption ?? "") : "";
    const previews = previewsOf(content);
    if (!previews.length) return [];
    const written = addressesIn(words, body);
    const found = previews.flatMap((p, picture): LinkInfo[] => {
        const href = addressOf(str(p.matched_url)?.trim() ?? "");
        const [title, about] = [cut(p["og:title"]), cut(p["og:description"])];
        if (!href || !written.has(href) || !(title || about)) return [];
        const pictured = !!str(p["og:image"]) || p["beeper:image:encryption"] !== undefined;
        return [
            { href, title: title || about, ...(title && about ? { about } : {}), ...(pictured ? { picture } : {}) },
        ];
    });
    return found.filter((x, i) => found.findIndex((y) => y.href === x.href) === i).slice(0, MOST);
}
