import { useEffect, useState, type RefObject } from "react";
import { FIT, moveBy, zoomBy, type Point, type Sizes, type Zoom } from "./zoom.ts";

/** How much closer the buttons and the keys go. */
const STEP = 1.5;
/** How much closer a click on the photo goes. */
const CLICK = 2.5;
/** A pointer that moved fewer pixels than this was meant to stay still. */
const SLACK = 4;
/** How many pixels an arrow key moves the photo. */
const STRIDE = 80;
/** How many pixels a finger pulls a whole photo down to put it away. */
const AWAY = 90;
/** How many pixels one step of a wheel is. Browsers count them in pixels, lines or pages. */
const WHEEL_UNIT = [1, 16, 400];
/** Which way each arrow key moves the photo. */
const ARROWS: Record<string, Point> = {
    ArrowLeft: { x: STRIDE, y: 0 },
    ArrowRight: { x: -STRIDE, y: 0 },
    ArrowUp: { x: 0, y: STRIDE },
    ArrowDown: { x: 0, y: -STRIDE },
};

/** Safari on a Mac reports a pinch with events of its own. */
interface PinchEvent extends Event {
    scale: number;
    clientX: number;
    clientY: number;
}

/** The point in the middle of the fingers. */
const middleOf = (points: Point[]): Point => ({
    x: points.reduce((sum, p) => sum + p.x, 0) / points.length,
    y: points.reduce((sum, p) => sum + p.y, 0) / points.length,
});
/** How far apart two fingers are. Zero with only one. */
const spread = ([a, b]: Point[]): number => (a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0);

/**
 * Lets the person enlarge and move the photo in `stage`. A click beside the photo calls `onLeave`, and so does pulling a
 * whole photo down with a finger. `drop` is how far it has been pulled.
 */
export function useZoom(stage: RefObject<HTMLElement | null>, onLeave: () => void) {
    const [zoom, setZoom] = useState<Zoom>(FIT);
    /** Steps glide. What follows a finger or a wheel must not lag behind it. */
    const [glides, setGlides] = useState(false);
    const [drop, setDrop] = useState(0);

    const sizes = (): Sizes | undefined => {
        const img = stage.current?.querySelector("img");
        return stage.current && img
            ? {
                  stage: { width: stage.current.clientWidth, height: stage.current.clientHeight },
                  picture: { width: img.offsetWidth, height: img.offsetHeight },
              }
            : undefined;
    };
    const change = (next: (z: Zoom, s: Sizes) => Zoom, glide: boolean) => {
        const now = sizes();
        if (!now) return;
        setGlides(glide);
        setZoom((z) => next(z, now));
    };
    const step = (factor: number) => change((z, s) => zoomBy(z, factor, { x: 0, y: 0 }, s), true);
    const controls = { closer: () => step(STEP), further: () => step(1 / STEP), fit: () => change(() => FIT, true) };

    // Set up anew at each render, so it always holds the latest `onLeave`. What a gesture remembers is kept apart.
    const [gesture] = useState(() => ({ fingers: new Map<number, Point>(), moved: false, pinch: 1, pulled: 0 }));
    useEffect(() => {
        const el = stage.current;
        if (!el) return;
        const { fingers } = gesture;
        const fromMiddle = (p: { clientX: number; clientY: number }): Point => {
            const box = el.getBoundingClientRect();
            return { x: p.clientX - box.left - box.width / 2, y: p.clientY - box.top - box.height / 2 };
        };
        const onDown = (e: PointerEvent) => {
            if (e.button) return;
            gesture.moved = fingers.size > 0;
            gesture.pulled = 0;
            setDrop(0);
            fingers.set(e.pointerId, fromMiddle(e));
        };
        const onMove = (e: PointerEvent) => {
            const start = fingers.get(e.pointerId);
            if (!start) return;
            const to = fromMiddle(e);
            if (!gesture.moved && Math.hypot(to.x - start.x, to.y - start.y) < SLACK) return;
            gesture.moved = true;
            const before = [...fingers.values()];
            fingers.set(e.pointerId, to);
            const after = [...fingers.values()];
            const [from, at] = [middleOf(before), middleOf(after)];
            const factor = spread(before) ? spread(after) / spread(before) : 1;
            if (e.pointerType !== "mouse" && zoom.scale === 1 && fingers.size === 1) {
                gesture.pulled += at.y - from.y;
                setGlides(false);
                setDrop(Math.max(0, gesture.pulled));
                return;
            }
            change((z, s) => moveBy(zoomBy(z, factor, from, s), { x: at.x - from.x, y: at.y - from.y }, s), false);
        };
        const onEnd = (e: PointerEvent) => {
            fingers.delete(e.pointerId);
            const away = gesture.pulled >= AWAY && e.type === "pointerup";
            if (!gesture.pulled) return;
            gesture.pulled = 0;
            setGlides(true);
            setDrop(0);
            if (away) onLeave();
        };
        const onClick = (e: MouseEvent) => {
            // The second click of a double click would undo the first.
            if (gesture.moved || e.detail > 1) return;
            if (!(e.target instanceof HTMLImageElement)) {
                onLeave();
                return;
            }
            const at = fromMiddle(e);
            change((z, s) => (z.scale > 1 ? FIT : zoomBy(z, CLICK, at, s)), true);
        };
        const onWheel = (e: WheelEvent) => {
            e.preventDefault();
            // A pinch on a trackpad arrives as a wheel with Ctrl, in smaller amounts.
            const amount = e.deltaY * (WHEEL_UNIT[e.deltaMode] ?? 1) * (e.ctrlKey ? 0.01 : 0.002);
            const at = fromMiddle(e);
            change((z, s) => zoomBy(z, Math.exp(-amount), at, s), false);
        };
        const onPinch = (e: Event) => {
            e.preventDefault();
            const { scale, clientX, clientY } = e as PinchEvent;
            const factor = e.type === "gesturestart" ? 1 : scale / gesture.pinch;
            gesture.pinch = e.type === "gesturestart" ? 1 : scale;
            // On a phone the fingers were followed already.
            if (!fingers.size) change((z, s) => zoomBy(z, factor, fromMiddle({ clientX, clientY }), s), false);
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.metaKey || e.ctrlKey || e.altKey) return;
            const arrow = ARROWS[e.key];
            if (arrow) change((z, s) => moveBy(z, arrow, s), true);
            else if (e.key === "+" || e.key === "=") controls.closer();
            else if (e.key === "-") controls.further();
            else if (e.key === "0") controls.fit();
            else return;
            e.preventDefault();
        };
        const off = new AbortController();
        const { signal } = off;
        el.addEventListener("pointerdown", onDown, { signal });
        // Followed beyond the photo's space, so a drag that leaves it goes on and ends properly.
        window.addEventListener("pointermove", onMove, { signal });
        window.addEventListener("pointerup", onEnd, { signal });
        window.addEventListener("pointercancel", onEnd, { signal });
        window.addEventListener("resize", controls.fit, { signal });
        document.addEventListener("keydown", onKey, { signal });
        el.addEventListener("click", onClick, { signal });
        el.addEventListener("wheel", onWheel, { signal, passive: false });
        for (const type of ["gesturestart", "gesturechange"]) {
            el.addEventListener(type, onPinch, { signal, passive: false });
        }
        return () => off.abort();
    });
    return { zoom, drop, glides, ...controls };
}
