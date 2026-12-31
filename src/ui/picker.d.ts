/** @file The choices made at build time in vite.config.ts. */

declare module "emojibase-data/en/compact.json?picker" {
    /** One button in the picker, with its search text and skin tones. */
    export interface Emoji {
        unicode: string;
        label: string;
        words: string;
        skins?: string[];
    }
    const choices: Emoji[];
    export default choices;
}
