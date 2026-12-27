/** @file Message requests in words: what answering one does, and what Beepette can't do about one. */

import type { Conversation } from "../domain/inbox.ts";
import type { Capabilities, Chat } from "../domain/types.ts";

/** The chat of a conversation that the person hasn't accepted yet, if there is one. */
export const requestIn = (c: Conversation): Chat | undefined => c.chats.find((x) => x.aside === "request");

/**
 * What answering a request does. A message accepts it. With a reaction that depends on the network, and if the network
 * doesn't say how it handles requests, so does all of it.
 */
export function answering({ requests }: Capabilities, group: boolean): string {
    const told = `${group ? "the group" : "they"} may be told`;
    return requests
        ? `You haven't accepted it. Replying does that, reacting can too, and ${told}.`
        : `You haven't accepted it. Replying or reacting may do that, and ${told}.`;
}

/** Where to block or report someone, since Beepette does neither. `network` is undefined while that is unclear. */
export const elsewhere = (network: string | undefined): string =>
    `Beepette can't block or report anyone. Look for that in Beeper${network ? ` or in ${network}'s own app` : ""}.`;
