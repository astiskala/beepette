/**
 * @file Stands in for matrix-events-sdk, which matrix-js-sdk only needs for a few names and for a way to read polls that
 * Beepette doesn't use. See `src/beeper/polls.ts` for its own. `vite.config.ts` puts it in place.
 */

import { UnstableValue } from "matrix-js-sdk/lib/NamespacedValue";

export { NamespacedValue, UnstableValue } from "matrix-js-sdk/lib/NamespacedValue";

/** The two names of the event that starts a poll. */
export const M_POLL_START = new UnstableValue("m.poll.start", "org.matrix.msc3381.poll.start");

/** Reads no event, which the library treats like one in a form it doesn't know. */
export const ExtensibleEvents = { parse: (): undefined => undefined };
