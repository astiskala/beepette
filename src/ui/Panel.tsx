/** @file The boxes that menus and other small panels open in. */

import { ContextMenu } from "@base-ui/react/context-menu";
import { Menu } from "@base-ui/react/menu";
import { Popover } from "@base-ui/react/popover";
import { useContext, useRef, type ReactNode } from "react";
import { useBack } from "./back.ts";
import { OnTop } from "./onTop.ts";
import { usePhone } from "./touch.ts";

/** Lets Back close the panel around it. */
function Backs() {
    const at = useRef<HTMLSpanElement>(null);
    // Escape reaches whichever kind of panel this is, which then puts the focus back where it was.
    useBack(true, () => at.current?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    return <span ref={at} hidden />;
}

/** Where a panel opens, seen from what opened it. */
interface Place {
    side?: "top" | "bottom";
    align?: "start" | "center" | "end";
    sideOffset?: number;
}

/** The box of a menu: beside what opened it, or at the bottom of a phone, in reach of a thumb. */
export function MenuPanel({
    atPointer = false,
    className = "",
    finalFocus,
    children,
    ...place
}: Place & {
    /** It opens where someone clicks or presses, rather than from a button. */
    atPointer?: boolean;
    className?: string;
    finalFocus?: Menu.Popup.Props["finalFocus"];
    children: ReactNode;
}) {
    const Positioner = atPointer ? ContextMenu.Positioner : Menu.Positioner;
    return (
        <Menu.Portal container={useContext(OnTop)}>
            {usePhone() && <Menu.Backdrop className="menu-backdrop" />}
            <Positioner {...place} className="menu-place">
                <Menu.Popup className={`menu ${className}`} finalFocus={finalFocus}>
                    {children}
                    <Backs />
                </Menu.Popup>
            </Positioner>
        </Menu.Portal>
    );
}

/** The box of a panel that isn't a menu, such as the emoji. It opens in the same places. */
export function PopoverPanel({
    label,
    finalFocus,
    children,
    ...place
}: Place & { label: string; finalFocus?: Popover.Popup.Props["finalFocus"]; children: ReactNode }) {
    return (
        <Popover.Portal container={useContext(OnTop)}>
            {usePhone() && <Popover.Backdrop className="menu-backdrop" />}
            <Popover.Positioner {...place} className="menu-place">
                <Popover.Popup aria-label={label} className="menu min-w-0! p-0!" finalFocus={finalFocus}>
                    {children}
                    <Backs />
                </Popover.Popup>
            </Popover.Positioner>
        </Popover.Portal>
    );
}

/** Lies over the place that files are dragged to. */
export const DropHint = () => (
    <p className="pointer-events-none absolute inset-3 z-40 grid place-items-center rounded-xl border-2 border-dashed border-accent bg-page/90 text-center text-base font-medium">
        Drop files to attach them
    </p>
);
