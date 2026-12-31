/**
 * @file Makes the Back button or gesture of a phone close what is open. The browser's history gets one entry for each
 * such thing.
 */

import { useEffect, useLayoutEffect, useRef } from "react";
import { useTouch } from "./touch.ts";

/** Something that the Back button or gesture closes. */
interface Layer {
    close: () => void;
}

/** What lies on top of the first screen, the topmost last. */
const layers: Layer[] = [];
/** Waiting for the browser to arrive at an earlier entry, which takes it a moment. */
let walking: ReturnType<typeof setTimeout> | undefined;
/** Set while history is about to be matched to what is open. */
let planned: ReturnType<typeof setTimeout> | undefined;

/** How many entries this page has added below the current one. The browser keeps the number through a reload. */
const depth = (): number => {
    const state: unknown = history.state;
    return state && typeof state === "object" && "depth" in state && typeof state.depth === "number" ? state.depth : 0;
};

/** Gives the browser's history as many entries as there are layers. They only hold a number, never what is open. */
function match(): void {
    planned = undefined;
    if (walking) return;
    for (let n = depth(); n < layers.length; n++) history.pushState({ depth: n + 1 }, "");
    if (depth() <= layers.length) return;
    // Some browsers drop entries without a word. Nothing would ever arrive then.
    walking = setTimeout(() => {
        walking = undefined;
        history.replaceState({ depth: layers.length }, "");
    }, 1000);
    // One at a time, and the number is read again after each. After a reload that came while an entry was being added,
    // Chrome gives a number that is one too high, and going back that far would leave the page.
    history.back();
}

/** Waits until everything has opened and closed, as a menu often makes way for a dialog. */
const plan = (): void => {
    planned ??= setTimeout(match);
};

/** Closes what lies above the entry that the person went back to. */
function onPop(): void {
    if (walking) {
        clearTimeout(walking);
        walking = undefined;
    } else {
        for (const layer of layers.slice(depth()).toReversed()) layer.close();
    }
    // Going forward again can't reopen anything, and what refused to close needs its entry back.
    plan();
}

/** Listens for Back on a device used by touch. Belongs at the root of the page. */
export function useBackButton(): void {
    const touch = useTouch();
    useEffect(() => {
        if (!touch) return;
        window.addEventListener("popstate", onPop);
        // Entries can be left over from before a reload.
        plan();
        return () => window.removeEventListener("popstate", onPop);
    }, [touch]);
}

/**
 * Lets Back close something while it is open. On a computer Back leads to the place before (`trail.ts`). `under` is for the open chat,
 * which can change while something lies on top of it.
 */
export function useBack(open: boolean, close: () => void, under = false): void {
    const touch = useTouch();
    const latest = useRef(close);
    useLayoutEffect(() => {
        latest.current = close;
    });
    const on = open && touch;
    useEffect(() => {
        if (!on) return;
        const layer: Layer = { close: () => latest.current() };
        if (under) layers.unshift(layer);
        else layers.push(layer);
        plan();
        return () => {
            layers.splice(layers.indexOf(layer), 1);
            plan();
        };
    }, [on, under]);
}
