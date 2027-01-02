/** @file Finds the web addresses in plain text. */

import { LinkifyIt } from "linkify-it";

/**
 * Finds addresses, but only those written out in full. A guess such as "example.com" could turn ordinary words into a
 * link.
 */
const finder = new LinkifyIt({ fuzzyLink: false, fuzzyEmail: false, fuzzyIP: false })
    .add("ftp:", null)
    .add("//", null)
    .add("mailto:", null);

/** A web address, and the place in the text where it starts and ends. */
export interface FoundLink {
    from: number;
    to: number;
    url: string;
}

/** An address or a site's name in a text, as far as the end of its path. */
const NAMED =
    /(?<![\p{L}\p{N}_-]\.?)(?:https?:\/\/)?(?:(?:[\p{L}\p{N}_-]+\.)+\p{L}[\p{L}\p{N}-]+|\d+(?:\.\d+){3})(?::\d+)?(?:[/?#]\S*)?/giu;
/** The host of an address, or nothing if it isn't one. */
const hostOf = (address: string) => (URL.canParse(address) ? new URL(address).host.replace(/^www\./, "") : "");

/**
 * The host that an address really leads to, if the words of its link name another one. A name before an @ counts too,
 * although browsers ignore it, and characters that don't show are passed over.
 */
export function elsewhere(words: string, address: string): string | undefined {
    const host = hostOf(address);
    const named =
        words
            .normalize("NFKC")
            .replaceAll(/\p{Default_Ignorable_Code_Point}/gu, "")
            .match(NAMED) ?? [];
    const others = named.map((x) => hostOf(/^https?:/i.test(x) ? x : `https://${x}`)).filter((x) => x && x !== host);
    return host && others.length ? host : undefined;
}

/** Finds the http and https addresses in a text, in order. */
export const linksIn = (text: string): FoundLink[] =>
    (finder.match(text) ?? []).map(({ index, lastIndex, raw }) => ({ from: index, to: lastIndex, url: raw }));
