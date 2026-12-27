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

/** Finds the http and https addresses in a text, in order. */
export const linksIn = (text: string): FoundLink[] =>
    (finder.match(text) ?? []).map(({ index, lastIndex, raw }) => ({ from: index, to: lastIndex, url: raw }));
