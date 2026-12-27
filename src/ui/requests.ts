/** @file Message requests in words: what answering one does, and where to do what Beepette can't. */

import type { Conversation } from "../domain/inbox.ts";
import type { Capabilities, Chat } from "../domain/types.ts";

/** The chat of a conversation that the person hasn't accepted yet, if there is one. */
export const requestIn = (c: Conversation): Chat | undefined => c.chats.find((x) => x.aside === "request");

/**
 * What answering a request does. A message accepts it. With a reaction that depends on the network, and if the network
 * doesn't say how it handles requests, so does all of it.
 */
export const answering = ({ requests }: Capabilities): string =>
    `${requests ? "Replying accepts it, reacting can too," : "Replying or reacting may accept it,"} and they may be told.`;

/** Where to block or report someone, since Beepette does neither. `network` is undefined while that is unclear. */
export const elsewhere = (network: string | undefined): string =>
    `To block or report, use Beeper${network ? ` or ${network}` : ""}.`;
