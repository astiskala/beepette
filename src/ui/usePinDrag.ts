import { useState, type DragEvent } from "react";
import type { Conversation } from "../domain/inbox.ts";
import { movePin } from "./actions.ts";
import { useSnapshot, useSource } from "./data.ts";

/** Marks a drag as one of a pin. Which pin it is stays out of it, because other pages could read it. */
const KIND = "application/x-beepette-pin";

/** The pin being dragged. Only one can be at a time. */
let dragged: string | undefined;

/** Lets a pinned chat be dragged to the place of another. Gives the attributes for its button. */
export function usePinDrag(c: Conversation, pins: Conversation[]) {
    const source = useSource();
    const [over, setOver] = useState(false);
    const can = useSnapshot().changes === "on" && pins.length > 1;
    const takes = (e: DragEvent) => dragged !== undefined && dragged !== c.id && e.dataTransfer.types.includes(KIND);
    return {
        draggable: can,
        "data-over": over || undefined,
        onDragStart: (e: DragEvent) => {
            dragged = c.id;
            e.dataTransfer.setData(KIND, "pin");
            e.dataTransfer.effectAllowed = "move";
        },
        onDragEnd: () => (dragged = undefined),
        onDragOver: (e: DragEvent) => {
            if (!takes(e)) return;
            e.preventDefault();
            setOver(true);
        },
        onDragLeave: () => setOver(false),
        onDrop: (e: DragEvent) => {
            setOver(false);
            const from = pins.find((p) => p.id === dragged);
            if (!takes(e) || !from) return;
            e.preventDefault();
            movePin(source, pins, from, pins.indexOf(c));
        },
    };
}
