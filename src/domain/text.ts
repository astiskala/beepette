/** @file Small helpers for names and words. */

/** A steady colour for a name, as a hue in degrees. */
export function hueOf(text: string): number {
    let hue = 7;
    for (const c of text) hue = (hue * 33 + (c.codePointAt(0) ?? 0)) % 360;
    return hue;
}

/** The first character as a person sees it, not half of an emoji. */
export const firstLetter = (word: string): string => (Array.from(word)[0] ?? "").toLocaleUpperCase();

/** Text for comparing words: without accents, and in lower case. */
export const fold = (s: string): string => s.normalize("NFKD").replaceAll(/\p{M}/gu, "").toLocaleLowerCase();

const LIST = new Intl.ListFormat("en-GB", { type: "conjunction" });

/** "a, b and c". */
export const inWords = (list: string[]): string => LIST.format(list);

/** Up to three names, or the first two and how many more there are, for places without room for all. */
export const inShort = (list: string[]): string =>
    list.length > 3 ? inWords([...list.slice(0, 2), `${list.length - 2} more`]) : inWords(list);
