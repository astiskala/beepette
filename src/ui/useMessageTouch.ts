import { useRef, type MouseEvent, type PointerEvent } from "react";
import type { Message } from "../domain/types.ts";
import { isBubble, startReply } from "./messageTools.ts";
import { useSwipe } from "./useSwipe.ts";
import { useTouch } from "./touch.ts";

/** Two taps within this many milliseconds belong together. */
const TWICE = 350;

/** What the gestures need to know about the messages, and what they do. */
interface Options {
    convo: string;
    /** The message at a place in the page. */
    at: (el: Element) => Message | undefined;
    canReply: (m: Message) => boolean;
    /** What a double click or a double tap does. */
    onDouble: (m: Message) => void;
}

/** What a finger can do to a message besides a long press: a swipe replies to it, and a double tap reacts. */
export function useMessageTouch({ convo, at, canReply, onDouble }: Options) {
    const touch = useTouch();
    const last = useRef({ finger: false, id: "", time: 0 });
    const swipe = useSwipe((target) => {
        const el = target.closest<HTMLElement>("[data-msg]");
        const m = el && at(el);
        if (!touch || !m || !canReply(m)) return undefined;
        return { el, ways: { right: () => startReply(convo, m) } };
    });
    const double = (target: EventTarget) => {
        const m = target instanceof Element && isBubble(target) ? at(target) : undefined;
        if (m) onDouble(m);
    };
    return {
        ...swipe,
        onPointerDown: (e: PointerEvent) => {
            last.current.finger = e.pointerType !== "mouse";
            swipe.onPointerDown(e);
        },
        // Browsers disagree on whether two taps make a double click, so taps are counted here.
        onClick: (e: MouseEvent) => {
            if (!last.current.finger || !(e.target instanceof Element)) return;
            const id = e.target.closest<HTMLElement>("[data-msg]")?.dataset.msg ?? "";
            const twice = id !== "" && id === last.current.id && e.timeStamp - last.current.time < TWICE;
            last.current.id = twice ? "" : id;
            last.current.time = e.timeStamp;
            if (twice) double(e.target);
        },
        onDoubleClick: (e: MouseEvent) => {
            if (!last.current.finger) double(e.target);
        },
    };
}
