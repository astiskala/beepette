/**
 * Stands in for unhomoglyph, a table of letters that look alike. matrix-js-sdk uses it to add an address to names that
 * could be mistaken for each other. Beepette never shows that address. `vite.config.ts` puts it in place.
 */
const unchanged = (text: string): string => text;

export default unchanged;
