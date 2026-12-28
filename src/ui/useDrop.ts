import { useState, type DragEvent } from "react";
import { useSnapshot } from "./data.ts";
import { useUi } from "./state.ts";
import { addFiles } from "./tray.ts";

/** Takes files dropped anywhere on a conversation or a thread, for its composer. Without a name it takes none. */
export function useDrop(convo: string | undefined) {
    const { changes } = useSnapshot();
    const editing = useUi((s) => convo !== undefined && !!s.edits[convo]);
    const [over, setOver] = useState(false);
    const ok = convo !== undefined && changes === "on" && !editing;
    const holds = (e: DragEvent) => e.dataTransfer.types.includes("Files");
    return {
        over,
        handlers: {
            onDragOver: (e: DragEvent) => {
                if (!holds(e)) return;
                // Without this the browser would leave Beepette and open the file.
                e.preventDefault();
                e.dataTransfer.dropEffect = ok ? "copy" : "none";
                setOver(ok);
            },
            onDragLeave: (e: DragEvent) => {
                if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) setOver(false);
            },
            onDrop: (e: DragEvent) => {
                if (!holds(e)) return;
                e.preventDefault();
                setOver(false);
                if (ok) void addFiles(convo, [...e.dataTransfer.files]);
            },
        },
    };
}
