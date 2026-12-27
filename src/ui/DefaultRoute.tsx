import { useId } from "react";
import type { Conversation } from "../domain/inbox.ts";
import { membersOf, routeName, useInbox } from "./data.ts";
import { omit, useUi } from "./state.ts";

/** The choice of the network that a merged chat goes back to. Beeper's apps each keep their own too. */
export function DefaultRoute({ c }: { c: Conversation }) {
    const { dir } = useInbox();
    const id = useId();
    const preferred = useUi((s) => s.preferred[c.id]);
    const known = c.chats.some((x) => x.id === preferred);
    const choose = (chatId: string) =>
        useUi.setState((s) => ({
            preferred: chatId ? { ...s.preferred, [c.id]: chatId } : omit(s.preferred, c.id),
        }));
    return (
        <section className="border-b border-line px-4 py-3 text-sm">
            <label htmlFor={id} className="block font-medium">
                Default network
            </label>
            <select
                id={id}
                value={known ? preferred : ""}
                aria-describedby={`${id}-how`}
                onChange={(e) => choose(e.target.value)}
                className="mt-1 w-full rounded-md border border-edge bg-page px-2 py-1"
            >
                <option value="">None, use the latest</option>
                {membersOf(c, dir).map((chat) => (
                    <option key={chat.id} value={chat.id}>
                        {routeName(chat, c, dir)}
                    </option>
                ))}
            </select>
            <p id={`${id}-how`} className="mt-1 text-xs text-soft">
                Messages go where the last one came in. With a default, they return to it 30 minutes after you last
                wrote. This is set for this browser only.
            </p>
        </section>
    );
}
