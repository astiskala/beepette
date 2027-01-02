/**
 * @file Reads what a person types into the message search: words, phrases in quotation marks, and operators such as
 * `has:image`, which stand for the same choices as the filters beside it.
 */

import type { Kind } from "./findable.ts";
import { fieldOf, startOf, type SearchFilter } from "./searchFilter.ts";
import { fold } from "./text.ts";

/** Phones write curly quotation marks by themselves. */
const QUOTE = '["“”„]';
const PHRASE = `${QUOTE}([^"“”„]*)(?:${QUOTE}|$)`;
/** The operators, with what the help says about each. */
const OPERATORS = [
    { name: "from", says: "me, others or part of a name" },
    { name: "has", says: "image, video, file, voice or link" },
    { name: "is", says: "dm or group" },
    { name: "network", says: "WhatsApp, for example" },
    { name: "account", says: "one of several on a network" },
    { name: "after", says: "from this day on, such as 2026-01-31" },
    { name: "before", says: "earlier than this day" },
] as const;
/** The name of one of them. */
type Operator = (typeof OPERATORS)[number]["name"];

const TERM = new RegExp(`${PHRASE}|\\S+`, "gu");
const TOKEN = new RegExp(
    `(${OPERATORS.map((o) => o.name).join("|")}):(?:${PHRASE}|(\\S*))|${QUOTE}[^"“”„]*(?:${QUOTE}|$)|\\S+`,
    "giu",
);

/** The words and phrases to look for, without differences in case or accents. A phrase without an end goes on to the last word. */
export const termsOf = (query: string): string[] =>
    [...query.matchAll(TERM)]
        .map(([all, phrase]) =>
            fold(phrase ?? all)
                .trim()
                .replaceAll(/\s+/g, " "),
        )
        .filter(Boolean);

/** A network or account that a search can be narrowed to, with the names that it goes by. */
export interface Place {
    part: "network" | "account";
    id: string;
    names: string[];
}

/** The parts of a filter in groups. What belongs together is replaced together. */
const PARTS = [["network", "account"], ["by", "sender"], ["who"], ["kinds"], ["from"], ["to"]] as const;
/** One such group. */
type Part = (typeof PARTS)[number];

/** A word, a phrase or an operator, and where it stands in what was typed. */
interface Token {
    start: number;
    end: number;
    text: string;
    operator?: Operator;
    value: string;
    quoted: boolean;
}

/** Takes apart what was typed. */
function tokensOf(query: string): Token[] {
    return [...query.matchAll(TOKEN)].map((m) => {
        const [text, name, phrase, plain] = m;
        const operator = OPERATORS.find((o) => o.name === name?.toLowerCase())?.name;
        return {
            start: m.index,
            end: m.index + text.length,
            text,
            ...(operator ? { operator } : {}),
            value: (phrase ?? plain ?? "").trim(),
            quoted: phrase !== undefined,
        };
    });
}

/** The kinds, by each name that `has:` knows. */
const HAS = new Map<string, Kind>([
    ...(["image", "video", "file", "voice", "link"] as const).map((k) => [k, k] as const),
    ["photo", "image"],
    ["document", "file"],
]);
const IS = new Map<string, "direct" | "groups">([
    ["dm", "direct"],
    ["direct", "direct"],
    ["group", "groups"],
    ["groups", "groups"],
]);

/** A name without spaces, marks and capitals, so that "Google Messages" is found without its space. */
const bare = (name: string) => fold(name).replaceAll(/[^\p{L}\p{N}]/gu, "");

/** The network or account with this name. Nothing if two have it, since a guess could hide what the person looks for. */
function placeOf(part: Place["part"], value: string, places: Place[]): string | undefined {
    const named = bare(value);
    const fits = places.filter((p) => p.part === part && !!named && p.names.some((n) => bare(n) === named));
    return fits.length === 1 ? fits[0]?.id : undefined;
}

/** Who `from:` stands for. In quotation marks it is a name. */
function senderOf({ value, quoted }: Token): SearchFilter {
    const word = value.toLowerCase();
    return !quoted && (word === "me" || word === "others") ? { by: word } : { sender: value };
}

/** What an operator stands for. Undefined if its value means nothing, or not yet. */
function meaningOf(token: Token, places: Place[]): SearchFilter | undefined {
    const { operator, value } = token;
    if (!operator || !value) return undefined;
    const word = value.toLowerCase();
    if (operator === "from") return senderOf(token);
    if (operator === "has") {
        const kind = HAS.get(word);
        return kind && { kinds: [kind] };
    }
    if (operator === "is") {
        const who = IS.get(word);
        return who && { who };
    }
    if (operator === "after") return startOf(value) === undefined ? undefined : { from: value };
    if (operator === "before") {
        // The filter's last day counts too.
        const last = startOf(value, -1);
        return last === undefined ? undefined : { to: fieldOf(last) };
    }
    const id = placeOf(operator, value, places);
    return id === undefined ? undefined : { [operator]: id };
}

/** Puts one choice on top of others. Of the kinds a message needs any one, so those add up. */
export function combined(under: SearchFilter, over: SearchFilter): SearchFilter {
    const all: SearchFilter = {};
    for (const part of PARTS) {
        const from = part.some((k) => over[k] !== undefined) ? over : under;
        for (const k of part) if (from[k] !== undefined) Object.assign(all, { [k]: from[k] });
    }
    const kinds = [...new Set([...(under.kinds ?? []), ...(over.kinds ?? [])])];
    return kinds.length ? { ...all, kinds } : all;
}

/** What was typed, as words to look for and as a filter. An operator that means nothing stays among the words. */
export function readQuery(query: string, places: Place[]): { words: string; typed: SearchFilter } {
    const words: string[] = [];
    let typed: SearchFilter = {};
    for (const token of tokensOf(query)) {
        const meaning = meaningOf(token, places);
        if (meaning) typed = combined(typed, meaning);
        else words.push(token.text);
    }
    return { words: words.join(" "), typed };
}

/** Whether two filters agree on a part. */
const agree = (a: SearchFilter, b: SearchFilter, part: Part) =>
    part.every((k) => String(a[k] ?? "") === String(b[k] ?? ""));

/**
 * What to keep after the person changed the controls. `set` is what they chose there before, and `next` what they show
 * now. An operator that no longer says what the controls show is taken out of the text. The others stay as typed.
 */
export function adjusted(
    query: string,
    set: SearchFilter,
    next: SearchFilter,
    places: Place[],
): { query: string; filter: SearchFilter } {
    const now = combined(set, readQuery(query, places).typed);
    const changed = PARTS.filter((part) => !agree(now, next, part));
    const filter: SearchFilter = {};
    for (const part of PARTS) {
        const from = changed.includes(part) ? next : set;
        for (const k of part) if (from[k] !== undefined) Object.assign(filter, { [k]: from[k] });
    }
    const out = tokensOf(query).filter((t) => {
        const meaning = meaningOf(t, places);
        return meaning && changed.some((part) => part.some((k) => meaning[k] !== undefined));
    });
    const left = out.reduceRight((q, t) => q.slice(0, t.start) + q.slice(t.end), query);
    return { query: out.length ? left.replaceAll(/\s+/g, " ").trim() : query, filter };
}

/** Something to complete an operator with. */
export interface Suggestion {
    text: string;
    says: string;
}

/** Suggestions for the word at the cursor, and the part of the text that they replace. */
export interface Suggested {
    start: number;
    end: number;
    list: Suggestion[];
    /** The operator means nothing yet, so completing it is most likely what the person wants. */
    unfinished: boolean;
}

/** The most suggestions to show at a time. */
const MOST = 6;
/** Written so that it is read as one value. */
const written = (value: string) =>
    /[\s"“”„]|^(?:me|others)$/i.test(value) ? `"${value.replaceAll(/["“”„]/g, "")}"` : value;

/** What an operator can be followed by. */
function valuesOf(operator: Operator, { places, names, now }: Sources): Suggestion[] {
    if (operator === "from") {
        return [
            { text: "me", says: "Sent by me" },
            { text: "others", says: "Sent by others" },
            ...names.map((n) => ({ text: written(n), says: "" })),
        ];
    }
    if (operator === "has") {
        return [
            { text: "image", says: "Photos" },
            { text: "video", says: "Videos" },
            { text: "file", says: "Files" },
            { text: "voice", says: "Voice messages" },
            { text: "link", says: "Links" },
        ];
    }
    if (operator === "is") {
        return [
            { text: "dm", says: "Direct chats" },
            { text: "group", says: "Groups" },
        ];
    }
    if (operator === "network" || operator === "account") {
        return places
            .filter((p) => p.part === operator)
            .flatMap(({ names: [name] }) => (name ? [{ text: written(name), says: "" }] : []));
    }
    const [today, date] = [fieldOf(now), new Date(now)];
    const days = [
        { text: today, says: "Today" },
        { text: fieldOf(date.setDate(date.getDate() - 7)), says: "A week ago" },
        { text: `${today.slice(0, 7)}-01`, says: "The start of this month" },
        { text: `${today.slice(0, 4)}-01-01`, says: "The start of this year" },
    ];
    return days.filter((d, i) => days.findIndex((x) => x.text === d.text) === i);
}

/** What suggestions are made from. */
interface Sources {
    places: Place[];
    /** The people who could have sent something. */
    names: string[];
    now: number;
}

/** Quotation marks work without an operator, so the help names them too. */
const EXACT: Suggestion = { text: '"', says: "these exact words, in this order" };

/** Suggests how to go on at the cursor. With nothing typed it offers every operator, which doubles as the help. */
export function suggest(query: string, cursor: number, sources: Sources): Suggested {
    const offered = OPERATORS.filter(({ name }) => name !== "account" || sources.places.some((p) => p.part === name));
    const asOperators = (list: typeof offered) => list.map((o) => ({ text: `${o.name}:`, says: o.says }));
    if (!query.trim()) {
        return { start: 0, end: query.length, list: [...asOperators(offered), EXACT], unfinished: false };
    }
    const token = tokensOf(query).find((t) => t.start < cursor && cursor <= t.end);
    if (!token) return { start: cursor, end: cursor, list: [], unfinished: false };
    const { start, end, operator, value, text } = token;
    if (!operator) {
        // One letter would bring them up for nearly every search.
        const word = text.toLowerCase();
        const list = word.length < 2 ? [] : offered.filter((o) => o.name.startsWith(word));
        return { start, end, list: asOperators(list), unfinished: false };
    }
    const typed = bare(value);
    const list = valuesOf(operator, sources)
        .filter((v) => {
            const name = bare(v.text);
            return name !== typed && (name.includes(typed) || (!!v.says && bare(v.says).startsWith(typed)));
        })
        .slice(0, MOST)
        .map((v) => ({ text: `${operator}:${v.text}`, says: v.says }));
    return { start, end, list, unfinished: !meaningOf(token, sources.places) };
}

/** The text with a suggestion in place, and where the cursor belongs then. */
export function completed(
    query: string,
    { start, end }: Suggested,
    { text }: Suggestion,
): { query: string; cursor: number } {
    // After a value the next word can follow at once.
    const put = text === EXACT.text || text.endsWith(":") || query.startsWith(" ", end) ? text : `${text} `;
    return { query: query.slice(0, start) + put + query.slice(end), cursor: start + put.length };
}
