import type { MatrixClient } from "matrix-js-sdk";
import { obj } from "../beeper/formats.ts";
import { rearranged } from "../domain/pins.ts";
import { raw } from "./rawClient.ts";
import { isMerged, membersOf } from "./rooms.ts";
import { refusal } from "./writer.ts";

const ORDER = "com.beeper.favourites_order";

/** The order that Beeper keeps for the pins of the inbox. */
const savedOrder = (client: MatrixClient) => obj(raw(client).getAccountData(ORDER)?.getContent());

/** The chats that a saved order lists. */
const listed = ({ Inbox }: { Inbox?: unknown }): string[] =>
    Array.isArray(Inbox) ? Inbox.filter((x) => typeof x === "string") : [];

/** Reads and changes the order of the pinned chats. */
export class PinOrder {
    /** What the person asked for, until the server says the same. */
    private wanted: string[] | undefined;
    private last: Promise<unknown> = Promise.resolve();

    /** The place of each pinned chat, in the order that Beeper keeps. */
    places(client: MatrixClient): Map<string, number> {
        const list = this.wanted ?? listed(savedOrder(client));
        const inOrder = list.flatMap((id) => client.getRoom(id) ?? []);
        // A merged chat is pinned as itself, and shown through its members. So one that isn't listed yet counts too.
        const unlisted = client.getRooms().filter((r) => isMerged(r) && !list.includes(r.roomId));
        const pinned = [...inOrder, ...unlisted].filter((r) => r.tags["m.favourite"]);
        return new Map(
            pinned.flatMap((room, i) => [room.roomId, ...membersOf(room)].map((id): [string, number] => [id, i])),
        );
    }

    /** Saves a new order for these pins, one change at a time. `redraw` runs when what `places` says has changed. */
    async arrange(client: MatrixClient, shown: string[], redraw: () => void): Promise<void> {
        const wanted = rearranged(this.wanted ?? listed(savedOrder(client)), shown);
        this.wanted = wanted;
        redraw();
        const run = this.last
            .catch(() => undefined)
            .then(() => {
                const now = savedOrder(client);
                // Another device may have pinned something meanwhile, and other lists in the record aren't ours.
                return raw(client).setAccountData(ORDER, { ...now, Inbox: rearranged(listed(now), shown) });
            });
        this.last = run;
        try {
            await run;
        } catch (e) {
            throw new Error(refusal(e), { cause: e });
        } finally {
            if (this.wanted === wanted) {
                this.wanted = undefined;
                redraw();
            }
        }
    }
}
