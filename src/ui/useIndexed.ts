/** @file Keeps what was read from the search index in step with it, for message search and Activity alike. */

import { isEqual } from "es-toolkit";
import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import type { Entry } from "../domain/findable.ts";
import { useSource } from "./data.ts";
import { wordsOf } from "./notice.ts";

/** How long to collect changes to the index before asking again, in milliseconds. */
const EVERY = 400;
/** The longest time a timer in the browser can wait, in milliseconds. */
const LONGEST = 2 ** 31 - 1;

/** A question to the index. */
interface Question<T> {
    /** Asks it. A new function counts as a change, so keep it with `useCallback`. */
    ask: () => Promise<T>;
    /** Names the question. An answer to another one is never shown, and one to the same stays until the next is there. */
    about: string;
    /** The messages in an answer. The same function each time. */
    entriesIn: (answer: T) => Entry[];
    /** What to say if it fails without words of its own. */
    failed: string;
    /** How long to wait before asking, for someone who is still typing, in milliseconds. */
    pause?: number;
}

/** What is known at the moment. */
interface Indexed<T> {
    /** Undefined until there is an answer to this question. */
    answer: T | undefined;
    error: string | undefined;
    /** Tells whether a message in the answer may still be shown. */
    lasts: (e: Entry) => boolean;
}

/** Calls back once this moment has come, also if the computer slept through it. If it already has, nothing is drawn before. */
function useMoment(at: number, then: () => void): void {
    useLayoutEffect(() => {
        if (at === Infinity) return undefined;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const check = () => {
            clearTimeout(timer);
            const left = at - Date.now();
            if (left > 0) timer = setTimeout(check, Math.min(LONGEST, left));
            else then();
        };
        check();
        // Timers stand still while the page is suspended.
        document.addEventListener("visibilitychange", check);
        window.addEventListener("pageshow", check);
        window.addEventListener("focus", check);
        return () => {
            clearTimeout(timer);
            document.removeEventListener("visibilitychange", check);
            window.removeEventListener("pageshow", check);
            window.removeEventListener("focus", check);
        };
    }, [at, then]);
}

/**
 * Asks the index, and again a little after it changed or when a message in the answer has disappeared. Only one question
 * is under way at a time, however fast the index changes.
 */
export function useIndexed<T>({ ask, about, entriesIn, failed, pause = 0 }: Question<T>): Indexed<T> {
    const { searchCare } = useSource();
    const [known, setKnown] = useState<{ care: object; about: string; answer?: T; error?: string }>();
    /** Whatever ends by then is gone. It doesn't wait for the next answer, which may take long or fail. */
    const [now, setNow] = useState(() => Date.now());
    /** How often something in an answer has disappeared. */
    const [ended, setEnded] = useState(0);
    useEffect(() => {
        let [over, asking, again] = [false, false, false];
        let timer: ReturnType<typeof setTimeout> | undefined;
        const later = (wait: number) => {
            if (asking) again = true;
            else timer ??= setTimeout(run, wait);
        };
        const run = () => {
            timer = undefined;
            asking = true;
            const show = (what: { answer: T } | { error: string }) => {
                if (over) return;
                asking = false;
                const next = { care: searchCare, about, ...what };
                setKnown((old) =>
                    old?.care === searchCare && isEqual({ ...old, care: 0 }, { ...next, care: 0 }) ? old : next,
                );
                if (again) {
                    again = false;
                    later(EVERY);
                }
            };
            ask().then(
                (answer) => show({ answer }),
                (e: unknown) => show({ error: wordsOf(e, failed) }),
            );
        };
        later(pause);
        const stop = searchCare.watch(() => later(EVERY));
        return () => {
            over = true;
            stop();
            clearTimeout(timer);
        };
    }, [searchCare, ask, about, failed, pause, ended]);

    const current = known?.care === searchCare && known.about === about ? known : undefined;
    const lasts = (e: Entry) => e.until === undefined || e.until > now;
    const entries = current?.answer === undefined ? [] : entriesIn(current.answer);
    const next = entries.filter(lasts).reduce((at, e) => Math.min(at, e.until ?? Infinity), Infinity);
    const passed = useCallback(() => {
        setNow(Date.now());
        setEnded((n) => n + 1);
    }, []);
    useMoment(next, passed);
    return { answer: current?.answer, error: current?.error, lasts };
}
