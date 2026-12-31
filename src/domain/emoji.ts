/** @file Skin tones, and the different ways in which apps write the same emoji. */

/** The emoji offered first for a reaction. */
export const QUICK = ["👍", "❤️", "😂", "😮", "😢", "🙏"];

/** Skin tones from light to dark, as the characters that follow an emoji. */
export const TONES = ["🏻", "🏼", "🏽", "🏾", "🏿"] as const;
/** The person's skin tone, or nothing for plain yellow. */
export type Tone = "" | (typeof TONES)[number];

/** Every skin tone in an emoji. One that shows several people can hold more than one. */
const ANY = /\p{Emoji_Modifier}/gu;
/** Whether everyone in an emoji has this tone. */
const isAll = (emoji: string, tone: Tone): boolean => {
    const found = emoji.match(ANY);
    return !!found && found.every((t) => t === tone);
};

/**
 * An emoji in the person's skin tone, or as it is if it has none. `skins` lists its other versions, which only those
 * made of several characters need.
 */
export function toned(emoji: string, tone: Tone, skins: string[] = []): string {
    if (!tone) return emoji;
    return skins.find((s) => isAll(s, tone)) ?? (/^\p{Emoji_Modifier_Base}$/u.test(emoji) ? emoji + tone : emoji);
}

/** An emoji without the mark that asks for colour, to compare it. Two apps can send the same one with or without. */
export const bare = (emoji: string): string => emoji.replaceAll("\uFE0F", "");
