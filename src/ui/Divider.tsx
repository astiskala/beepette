import { LIST, useLayout } from "./layout.ts";
import { useUi } from "./state.ts";

/** The line between the list and the chat, which can be dragged or moved with the arrow keys. */
export function Divider() {
    const set = useUi((s) => s.set);
    const { list, most } = useLayout();
    const clamp = (w: number) => set({ listWidth: Math.min(most, Math.max(LIST.min, w)) });
    return (
        <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Chat list width"
            aria-valuenow={list}
            aria-valuemin={LIST.min}
            aria-valuemax={most}
            tabIndex={0}
            onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
            onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && clamp(e.clientX - 56)}
            onKeyDown={(e) =>
                e.key === "ArrowLeft" ? clamp(list - LIST.step) : e.key === "ArrowRight" && clamp(list + LIST.step)
            }
            className="absolute inset-y-0 right-0 z-10 hidden w-px cursor-col-resize bg-line after:absolute after:inset-y-0 after:-inset-x-1 hover:bg-accent md:block"
        />
    );
}
