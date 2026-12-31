/** @file The rules for new chats: how someone can be found on a network, and what a new group there needs. */

import type { Participant } from "./types.ts";

/** Someone a chat can be started with, as one account's network names them. */
export interface Reachable extends Pick<Participant, "id" | "name" | "picture"> {
    /** Tells apart people who share a name: a phone number, a username, or a group they are in. */
    detail?: string;
    /** The direct chat there is with them already. */
    chatId?: string;
}

/** Whether a network has told who this is. Without a name, a person goes by their id, which nobody can recognise. */
export const hasName = ({ id, name }: Pick<Participant, "id" | "name">): boolean => name !== id;

/** Puts people in order: by name, and after them those who only have a phone number or the like. */
export const byName = (a: { name: string }, b: { name: string }): number =>
    Number(/\p{L}/u.test(b.name)) - Number(/\p{L}/u.test(a.name)) || a.name.localeCompare(b.name);

/** The ways a network can find someone who isn't in the person's contacts. */
export interface Ways {
    /** By phone number with its country code. */
    phone?: boolean;
    /** Any phone number can be written to, without a check that it is in use. */
    anyPhone?: boolean;
    email?: boolean;
    username?: boolean;
    /** By a part of the name. */
    search?: boolean;
}

/** What a network asks of a new group. */
export interface GroupLimits {
    /** How many people it takes besides the person, who is always in it. */
    least: number;
    most?: number;
    /** Left out when the network doesn't take a name for a new group. Lengths are in bytes of UTF-8. */
    name?: { required: boolean; least: number; most?: number };
}

/** What people put between the digits of a phone number. */
const BETWEEN_DIGITS = /[\s().\-/]/g;
/** A phone number without anything between its digits. The shortest are service numbers. */
const PHONE = /^\+?\d{3,15}$/;
/** An email address, as far as it takes to tell it from a username. */
const EMAIL = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/;
/** A username, with or without the sign in front. */
const USERNAME = /^@?[^\s@+/]{2,}$/;

/** The phone number in what was typed, if it is one. */
function phoneIn(typed: string): string | undefined {
    const number = typed.replaceAll(BETWEEN_DIGITS, "");
    return PHONE.test(number) ? number : undefined;
}

/** What to ask a network for these words: for one exact address, for names like it, or for neither. */
export function lookupFor(typed: string, ways: Ways): { exact?: string; like?: string } {
    const words = typed.trim();
    const phone = phoneIn(words);
    if (phone) return ways.anyPhone || (ways.phone && phone.startsWith("+")) ? { exact: phone } : {};
    const exact = EMAIL.test(words) ? ways.email : USERNAME.test(words) && ways.username;
    return { ...(exact ? { exact: words } : {}), ...(ways.search && words.length > 1 ? { like: words } : {}) };
}

/** Whether these words are a phone number that this network can only find with a country code. */
export const lacksCountryCode = (typed: string, ways: Ways): boolean =>
    !!ways.phone && !ways.anyPhone && phoneIn(typed.trim())?.startsWith("+") === false;

/** "1 person" or "3 people". */
const count = (n: number): string => (n === 1 ? "1 person" : `${n} people`);

/** What is still wrong with a new group, in words, or nothing if the network should take it. */
export function groupProblem(limits: GroupLimits, name: string, people: number): string | undefined {
    const length = new TextEncoder().encode(name.trim()).length;
    if (limits.name?.required && !length) return "Give the group a name.";
    if (length && length < (limits.name?.least ?? 0)) return "This name is too short.";
    if (length > (limits.name?.most ?? Infinity)) return "This name is too long.";
    if (people < limits.least) return `Choose at least ${count(limits.least)}.`;
    if (people > (limits.most ?? Infinity)) return `Choose at most ${count(limits.most ?? 0)}.`;
    return undefined;
}
