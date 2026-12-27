/** @file Divides the width of the page between the rail, the list, the chat and its details. */

import { useSyncExternalStore } from "react";
import { useUi } from "./state.ts";

/** The width in pixels from which the list and the chat fit side by side. The `md:` classes switch at the same width. */
const SPLIT = 768;
/** The width of the rail in pixels. */
const RAIL = 56;
/** The width of the details in pixels, when they are beside the chat. */
const DETAILS = 288;
/** The least width in pixels that a chat needs to show who it is with, and which account it sends from. */
const CHAT = 360;
/** The width of the list in pixels: its limits, the usual one, and how far an arrow key moves it. */
export const LIST = { min: 260, usual: 312, max: 480, step: 16 };

/** How the page divides its width. */
export interface Layout {
    /** The list and the chat are both on screen. */
    split: boolean;
    /** How wide the list is now, and may get. The width the person chose comes back when there is room again. */
    list: number;
    most: number;
    /** The details fit beside the chat. Otherwise they lie on top of it. */
    beside: boolean;
}

/** Divides a width between the list and the chat, near the list's width that the person chose. */
export function layoutFor(width: number, wanted: number): Layout {
    const split = width >= SPLIT;
    const most = Math.max(LIST.min, Math.min(LIST.max, width - RAIL - CHAT));
    const list = Math.min(most, Math.max(LIST.min, wanted));
    return { split, list, most, beside: split && width - RAIL - list - DETAILS >= CHAT };
}

/** Calls back when the window changes size. Returns a way to stop that. */
const watch = (changed: () => void) => {
    window.addEventListener("resize", changed);
    return () => window.removeEventListener("resize", changed);
};

/** How the page divides its width now. */
export function useLayout(): Layout {
    const width = useSyncExternalStore(watch, () => window.innerWidth);
    return layoutFor(
        width,
        useUi((s) => s.listWidth),
    );
}
