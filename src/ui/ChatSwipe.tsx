import type { Conversation } from "../domain/inbox.ts";
import { swipeActions } from "./chatActions.ts";
import { useSource } from "./data.ts";

/** What swiping a chat does, seen behind its row while it is pulled aside. The chat's menu says the same. */
export function SwipeWays({ c }: { c: Conversation }) {
    const { left, right } = swipeActions(useSource(), c, []);
    return (
        <>
            {right && (
                <span aria-hidden data-way="right" className="swipe-way left-1">
                    <right.icon size={20} /> {right.short}
                </span>
            )}
            {left && (
                <span aria-hidden data-way="left" className="swipe-way right-1">
                    <left.icon size={20} /> {left.short}
                </span>
            )}
        </>
    );
}
