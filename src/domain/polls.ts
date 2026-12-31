/** @file The rules of a poll: which votes count, what choosing an option does, and what can go out. */

import type { Poll, PollRules } from "./types.ts";

/** One person's vote, as it arrived. */
export interface Vote {
    by: string;
    at: number;
    /** Ids of options. Anyone can put anything here. */
    answers: unknown[];
}

/** The answers that count: options the poll has, once each, and no more than it allows. */
const valid = ({ options, most }: Poll, answers: unknown[]): string[] =>
    [...new Set(answers)].filter((a): a is string => options.some((o) => o.id === a)).slice(0, most);

/** Counts each person's newest vote before the end. A secret poll shows only the person's own until then. */
export function tally(poll: Poll, votes: Vote[], me: string, endedAt?: number): Poll {
    const newest = new Map<string, string[]>();
    for (const v of votes.toSorted((a, b) => a.at - b.at)) {
        if (endedAt === undefined || v.at <= endedAt) newest.set(v.by, valid(poll, v.answers));
    }
    const cast = [...newest.values()].filter((a) => a.length > 0);
    const hidden = poll.secret && endedAt === undefined;
    return {
        ...poll,
        options: poll.options.map((o) => ({
            ...o,
            count: hidden ? 0 : cast.filter((a) => a.includes(o.id)).length,
            mine: newest.get(me)?.includes(o.id) ?? false,
        })),
        voters: cast.length,
        ...(endedAt === undefined ? {} : { ended: true }),
    };
}

/** What the person's vote becomes when they choose this option. Choosing the same one again takes it back. */
export function choose({ options, most }: Poll, id: string): string[] {
    const mine = options.filter((o) => o.mine).map((o) => o.id);
    if (mine.includes(id)) return mine.filter((x) => x !== id);
    return most === 1 ? [id] : [...mine, id];
}

/** Why a poll can't go out as it is, or undefined if it can. */
export function pollProblem(question: string, options: string[], rules: PollRules): string | undefined {
    if (!question) return "Write a question.";
    if (options.length < 2) return "Write at least two options.";
    if (rules.maxOptions !== undefined && options.length > rules.maxOptions) {
        return `This network takes up to ${rules.maxOptions} options.`;
    }
    if (rules.maxLength !== undefined && options.some((o) => o.length > (rules.maxLength ?? 0))) {
        return `This network takes options of up to ${rules.maxLength} characters.`;
    }
    if (!rules.repeats && new Set(options).size < options.length) return "Two options are the same.";
    return undefined;
}
