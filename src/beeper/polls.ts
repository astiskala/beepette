/**
 * @file Polls as Beeper's bridges write and read them, which is the unstable form of MSC3381. Sources are listed in
 * docs/protocol.md. Every reader treats its input as untrusted.
 */

import type { Poll } from "../domain/types.ts";
import { num, obj, str, type Json } from "./formats.ts";

/** The event that starts a poll. */
export const POLL = "org.matrix.msc3381.poll.start";
/** The event that casts a vote, or takes it back. */
export const VOTE = "org.matrix.msc3381.poll.response";
/** The event that ends a poll. */
export const POLL_END = "org.matrix.msc3381.poll.end";
/** The kind of poll that shows the count while it runs. */
const DISCLOSED = "org.matrix.msc3381.poll.disclosed";
/** Where polls keep plain words. */
const TEXT = "org.matrix.msc1767.text";

/** The words of a question or an option. */
const words = (v: unknown): string | undefined => str(obj(v)[TEXT]);

/** More options than any network offers would only slow the page down. */
const MOST_OPTIONS = 100;

/** The poll in a message without its votes, or undefined if there is none that can be shown. */
export function pollIn(content: Json): Poll | undefined {
    const start = obj(content[POLL]);
    const question = words(start.question);
    const answers = Array.isArray(start.answers) ? start.answers.slice(0, MOST_OPTIONS) : [];
    const options = answers.flatMap((a) => {
        const [id, text] = [str(obj(a).id), words(a)];
        return id && text ? [{ id, text, count: 0, mine: false }] : [];
    });
    if (!question || !options.length) return undefined;
    const most = Math.max(1, Math.floor(num(start.max_selections) ?? 1));
    return { kind: "poll", question, options, most, voters: 0, ...(start.kind === DISCLOSED ? {} : { secret: true }) };
}

/** The answers that a vote holds, still unchecked. Anyone can put anything there. */
export const answersIn = (content: Json): unknown[] => {
    const { answers } = obj(content[VOTE]);
    return Array.isArray(answers) ? answers : [];
};

/** The content of a new poll, with the question and options as plain text for apps that don't show polls. */
export const pollContent = (question: string, options: { id: string; text: string }[], most: number): Json => ({
    // Shown by apps that don't know about polls.
    [TEXT]: [question, ...options.map((o, i) => `${i + 1}. ${o.text}`)].join("\n"),
    [POLL]: {
        kind: DISCLOSED,
        max_selections: most,
        question: { [TEXT]: question },
        answers: options.map(({ id, text }) => ({ id, [TEXT]: text })),
    },
});

/** The content of a vote. It replaces the person's earlier vote, and no answers takes that back. */
export const voteContent = (pollId: string, answers: string[]): Json => ({
    "m.relates_to": { rel_type: "m.reference", event_id: pollId },
    [VOTE]: { answers },
});
