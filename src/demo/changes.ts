/** @file Changes to the invented chats. Each takes what is shown and gives what to show next. */

import { rearranged } from "../domain/pins.ts";
import type { Poll } from "../domain/types.ts";
import type { Draft, Snapshot } from "../source/source.ts";

/** Puts these pinned chats in this order. */
export function arranged(snap: Snapshot, ids: string[]): Snapshot {
    const members = (id: string) => snap.merged.find((m) => m.id === id)?.chatIds ?? [id];
    const pinned = snap.chats
        .filter((c) => c.pinOrder !== undefined)
        .sort((a, b) => (a.pinOrder ?? 0) - (b.pinOrder ?? 0))
        .map((c) => c.id);
    const places = new Map(rearranged(pinned, ids.flatMap(members)).map((id, i) => [id, i]));
    const chats = snap.chats.map((c) =>
        c.pinOrder === undefined ? c : { ...c, pinOrder: places.get(c.id) ?? c.pinOrder },
    );
    return { ...snap, chats };
}

/** Adds someone from another chat to a group, or takes them out. */
export function withMember(snap: Snapshot, id: string, personId: string, inside: boolean): Snapshot {
    const person = snap.chats.flatMap((c) => c.participants).find((p) => p.id === personId);
    const chats = snap.chats.map((c) => {
        if (c.id !== id) return c;
        const others = c.participants.filter((p) => p.id !== personId);
        return { ...c, participants: inside && person ? [...others, person] : others };
    });
    return { ...snap, chats };
}

/** A new poll that nobody has voted in yet. */
export const asked = (question: string, { options, most }: NonNullable<Draft["poll"]>): Poll => ({
    kind: "poll",
    question,
    options: options.map((text, i) => ({ id: String(i), text, count: 0, mine: false })),
    most,
    voters: 0,
});
