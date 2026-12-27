import type { Conversation } from "../domain/inbox.ts";
import { swipeActions } from "./chatActions.ts";
import { useSnapshot, useSource } from "./data.ts";
import { usePicking } from "./picking.ts";
import { useTouch } from "./touch.ts";
import { useSwipe } from "./useSwipe.ts";

/** Lets chats in the list be swiped, where fingers are used and changes are possible. */
export function useChatSwipe(order: Conversation[]) {
    const source = useSource();
    const touch = useTouch();
    const picks = usePicking((s) => !!s.ids || !!s.busy);
    const swipes = useSnapshot().changes === "on" && touch && !picks;
    const handlers = useSwipe((target) => {
        const el = target.closest<HTMLElement>("[data-swipes]");
        const c = order.find((x) => x.id === el?.dataset.swipes);
        if (!swipes || !el || !c) return undefined;
        const { left, right } = swipeActions(source, c, order);
        return { el, ways: { ...(left && { left: left.run }), ...(right && { right: right.run }) } };
    });
    return { swipes, handlers };
}
