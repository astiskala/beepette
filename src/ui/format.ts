/** @file Puts times, sizes and names in words, in the person's own language and time zone. */

import type { Spot } from "../domain/types.ts";

const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const short = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
const longDate = new Intl.DateTimeFormat(undefined, {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
});
const date = new Intl.DateTimeFormat(undefined, { dateStyle: "long" });
const full = new Intl.DateTimeFormat(undefined, { dateStyle: "full", timeStyle: "short" });

/** How many calendar days ago something was, in the person's time zone. */
const daysAgo = (at: number) =>
    Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000);

/** The time of day. */
export const clock = (at: number) => time.format(at);
/** The date in words. */
export const dateName = (at: number) => date.format(at);
/** The full date and time. */
export const exact = (at: number) => full.format(at);
/** A time for the list: the hour today, the weekday this week, and the date before that. Nothing for a chat without messages. */
export function listTime(at: number): string {
    if (!at) return "";
    const d = daysAgo(at);
    if (d <= 0) return time.format(at);
    return (d < 7 ? weekday : short).format(at);
}
/** A time ahead, or one that just passed. */
export function dueTime(at: number): string {
    const d = -daysAgo(at);
    return d === 0 ? time.format(at) : `${d > 0 && d < 7 ? weekday.format(at) : short.format(at)}, ${time.format(at)}`;
}
/** Says when a reminder is. Beeper keeps one that is due until the person marks it done there. */
export const reminderText = (at: number): string => `Reminder ${at <= Date.now() ? "due since " : ""}${dueTime(at)}`;
/** A day in words, for the line between two days. */
export function dayName(at: number): string {
    const d = daysAgo(at);
    if (d === 0) return "Today";
    return d === 1 ? "Yesterday" : longDate.format(at);
}
/** The size of a file in words. */
export const fileSize = (n: number) =>
    n < 999_500 ? `${Math.max(1, Math.round(n / 1e3))} KB` : `${(n / 1e6).toFixed(1)} MB`;
/** A length of time as minutes and seconds. */
export const minutes = (seconds: number) => {
    const s = Math.round(seconds);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

const letters = new Intl.Segmenter();
/** How many characters at the end of a file name always show. */
const END = 12;

/** A long file name in two parts. Only the first may be shortened, so the number and the type at the end stay. */
export function cutName(name: string): [start: string, end: string] {
    const all = Array.from(letters.segment(name), (s) => s.segment);
    if (all.length <= 2 * END) return [name, ""];
    return [all.slice(0, -END).join(""), all.slice(-END).join("")];
}

/** The address of a page with a map of a place. */
export const mapOf = ({ lat, long }: Spot): string =>
    `https://www.openstreetmap.org/?mlat=${lat}&mlon=${long}#map=16/${lat}/${long}`;
