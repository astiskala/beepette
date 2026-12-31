/** @file Lets rows be pulled aside with a finger. */

import { useRef, type PointerEvent } from "react";
import { buzz } from "./touch.ts";

/** A finger that moved fewer pixels than this may still want to tap, press or scroll. */
const SLACK = 10;
/** How many pixels something has to be pulled before letting go does anything. */
const REACH = 72;
/** How many pixels at the sides of the screen to leave alone. Phones use a swipe from there to go back. */
const EDGE = 24;
/** How long a row takes to glide back, in milliseconds. */
const SETTLE = 200;

/** What a swipe each way does. */
export interface Ways {
    left?: () => void;
    right?: () => void;
}

/** A row under a finger, and where that finger went down. */
interface Pull {
    id: number;
    x: number;
    y: number;
    el: HTMLElement;
    ways: Ways;
    /** Which way it was pulled far enough. */
    armed: keyof Ways | undefined;
    /** The finger went sideways, so it isn't scrolling or tapping. */
    sideways: boolean;
}

/** Whether something under the finger needs sideways movement itself. */
function hasOwnUse(target: Element, within: Element): boolean {
    if (target.closest("input, textarea, video, audio")) return true;
    for (let el: Element | null = target; el && el !== within; el = el.parentElement) {
        if (el.scrollWidth > el.clientWidth && /auto|scroll/.test(getComputedStyle(el).overflowX)) return true;
    }
    return false;
}

/** Lets what was pulled glide back. */
function settle({ el }: Pull): void {
    el.dataset.settling = "";
    el.style.setProperty("--swipe", "0px");
    delete el.dataset.armed;
    setTimeout(() => {
        if (el.dataset.settling === undefined) return;
        delete el.dataset.settling;
        delete el.dataset.swipe;
        el.style.removeProperty("--swipe");
    }, SETTLE);
}

/** Puts what is pulled under the finger. It follows less eagerly once it has gone far enough. */
function follow(pull: Pull, moved: number): void {
    const { el, ways } = pull;
    const way = moved < 0 ? "left" : "right";
    const far = ways[way] ? Math.abs(moved) : 0;
    const shown = Math.min(far, REACH) + Math.max(0, far - REACH) * 0.3;
    const armed = far >= REACH ? way : undefined;
    if (armed && armed !== pull.armed) buzz();
    pull.armed = armed;
    el.style.setProperty("--swipe", `${Math.sign(moved) * shown}px`);
    el.dataset.swipe = way;
    if (armed) el.dataset.armed = "";
    else delete el.dataset.armed;
}

/**
 * Swipes on the rows of a list. The handlers go on the list. `find` says which row a finger is on, and what can be done
 * to it. The styles do the rest: the row gets `data-swipe`, `data-armed` and `--swipe`, without being drawn again.
 */
export function useSwipe(find: (target: Element) => { el: HTMLElement; ways: Ways } | undefined) {
    const now = useRef<Pull>(undefined);
    const drop = () => {
        if (now.current?.sideways) settle(now.current);
        now.current = undefined;
    };
    return {
        onPointerDown: (e: PointerEvent) => {
            // A second finger wants something else.
            drop();
            if (e.pointerType === "mouse" || !e.isPrimary || !(e.target instanceof Element)) return;
            if (e.clientX < EDGE || e.clientX > window.innerWidth - EDGE || hasOwnUse(e.target, e.currentTarget)) {
                return;
            }
            const row = find(e.target);
            if (!row || (!row.ways.left && !row.ways.right)) return;
            now.current = { id: e.pointerId, x: e.clientX, y: e.clientY, ...row, armed: undefined, sideways: false };
        },
        onPointerMove: (e: PointerEvent) => {
            const pull = now.current;
            if (pull?.id !== e.pointerId) return;
            const x = e.clientX - pull.x;
            const y = Math.abs(e.clientY - pull.y);
            if (!pull.sideways) {
                if (Math.max(Math.abs(x), y) < SLACK) return;
                // A long press may have opened a menu under the finger.
                if (Math.abs(x) < y * 1.5 || document.querySelector("[role=menu]")) {
                    now.current = undefined;
                    return;
                }
                pull.sideways = true;
                delete pull.el.dataset.settling;
            }
            follow(pull, x);
        },
        onPointerUp: (e: PointerEvent) => {
            const pull = now.current;
            if (pull?.id !== e.pointerId) return;
            const act = pull.armed && pull.ways[pull.armed];
            drop();
            act?.();
        },
        // The browser took over, to scroll or to go back.
        onPointerCancel: drop,
    };
}
