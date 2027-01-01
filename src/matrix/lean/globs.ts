/**
 * @file Stands in for re2js, which matrix-js-sdk uses only to match the patterns of push rules. Like re2js it takes time
 * in proportion to the text, whatever the pattern, because others choose both. `vite.config.ts` puts it in place.
 */

/** One step of a pattern: a character, any one character, or any number of them. */
type Step = { char: string } | "one" | "many";

/** What may stand before and after a match. */
type Edge = "text" | "word" | "anywhere";

/** How the library writes the pattern it wants for whole texts and for words, around the part that differs. */
const FORMS: [Edge, string, string][] = [
    ["text", "^(", ")$"],
    ["word", "(?:^|\\W)(", ")(?:\\W|$)"],
];
/** What the library writes for a pattern that is too long, to match nothing. */
const NEVER = "[^\\s\\S]";
/** A piece of a pattern as the library writes it: an escaped character, a wildcard, or a character. */
const PIECE = /\\(.)|(\.\*)|(\.)|([^\\[\](){}|^$+?*])/gsuy;
/** A character that can be part of a word. Only those of English count, as in re2js. */
const WORD = /^\w$/;

/** Gives a character the form in which it is compared. */
type Fold = (char: string) => string;

/** Reads the steps of a pattern. Throws at anything the library didn't write before, rather than match it wrongly. */
function stepsOf(source: string, fold: Fold): Step[] {
    const pieces = [...source.matchAll(PIECE)];
    if (pieces.reduce((n, [piece]) => n + piece.length, 0) !== source.length) throw new Error("Unknown pattern");
    return pieces.map(([, escaped, many, one, plain]) => {
        if (many) return "many";
        return one ? "one" : { char: fold(escaped ?? plain ?? "") };
    });
}

/** A pattern that is ready to use. */
class Pattern {
    private readonly steps: Step[] | undefined;
    private readonly edge: Edge;

    constructor(
        source: string,
        private readonly fold: Fold,
    ) {
        const form = FORMS.find(([, before, after]) => source.startsWith(before) && source.endsWith(after));
        const [edge, before, after] = form ?? ["anywhere", "", ""];
        const inner = source.slice(before.length, source.length - after.length);
        this.edge = edge;
        this.steps = inner === NEVER ? undefined : stepsOf(inner, fold);
    }

    /** Whether the pattern is in this text. Follows every way to match at once, one character after another. */
    test(text: string): boolean {
        const { steps } = this;
        if (!steps) return false;
        const chars = Array.from(text, this.fold);
        let at = new Set<number>();
        for (let i = 0; i <= chars.length; i++) {
            if (this.isEdge(chars[i - 1])) at.add(0);
            // A set also visits what is added on the way.
            for (const n of at) if (steps[n] === "many") at.add(n + 1);
            if (at.has(steps.length) && this.isEdge(chars[i])) return true;
            at = onward(steps, at, chars[i]);
        }
        return false;
    }

    /** Whether a match may begin or end beside this character, or at the end of the text. */
    private isEdge(beside: string | undefined): boolean {
        return beside === undefined || this.edge === "anywhere" || (this.edge === "word" && !WORD.test(beside));
    }
}

/** The places in a pattern that one more character leads to. A wildcard stops at the end of a line, as in re2js. */
function onward(steps: Step[], at: Set<number>, char: string | undefined): Set<number> {
    const next = new Set<number>();
    for (const n of at) {
        const step = steps[n];
        if (step === undefined || char === undefined) continue;
        if (typeof step === "object") {
            if (step.char === char) next.add(n + 1);
        } else if (char !== "\n") next.add(step === "many" ? n : n + 1);
    }
    return next;
}

/** The part of re2js that the library uses, with the number that re2js gives its flag. */
export const RE2JS = {
    CASE_INSENSITIVE: 1,
    /** Gets a pattern ready. */
    compile: (source: string, flags = 0): Pattern =>
        new Pattern(source, flags === RE2JS.CASE_INSENSITIVE ? (c) => c.toLowerCase() : (c) => c),
};
