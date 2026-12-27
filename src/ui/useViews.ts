import type { Scope } from "../domain/inbox.ts";
import { useNewActivity } from "./useActivity.ts";
import { useInbox, useOutbox } from "./data.ts";
import { useUi } from "./state.ts";
import { viewsFor, type ViewItem } from "./views.ts";

/** The lists to offer now, in all chats or within one network or label. */
export function useViews(scope: Scope = {}): ViewItem[] {
    const { all } = useInbox();
    const view = useUi((s) => s.view);
    const messages = { outbox: useOutbox(scope).length, activity: useNewActivity(scope) };
    return viewsFor(all, scope, view, messages);
}
