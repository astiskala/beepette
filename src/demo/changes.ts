/** @file Changes to the invented chats. Each takes what is shown and gives what to show next. */

import { rearranged } from "../domain/pins.ts";
import { previewOf } from "../domain/preview.ts";
import type { Chat, Message, Poll } from "../domain/types.ts";
import type { Draft, Snapshot } from "../source/source.ts";
import { people } from "./invented.ts";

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

/** A new chat with one member of a group. */
export const direct = (id: string, { route, capabilities }: Chat, person: Chat["participants"][number]): Chat => ({
    ...{ id, name: person.name, route, capabilities, group: false, participants: people(person.name), preview: "" },
    ...(person.picture ? { picture: person.picture } : {}),
    ...{ archived: false, lowPriority: false, muted: false, unread: 0, markedUnread: false, mentions: 0 },
    ...{ lastActivity: Date.now(), lastMessage: "none" },
});

/** A new poll that nobody has voted in yet. */
export const asked = (question: string, { options, most }: NonNullable<Draft["poll"]>): Poll => ({
    kind: "poll",
    question,
    options: options.map((text, i) => ({ id: String(i), text, count: 0, mine: false })),
    most,
    voters: 0,
});

/** A poll with the person's vote counted, in place of an earlier one. */
export function voted(poll: Poll, answers: string[]): Poll {
    const options = poll.options.map((o) => {
        const mine = answers.includes(o.id);
        return { ...o, mine, count: o.count + Number(mine) - Number(o.mine) };
    });
    const before = poll.options.some((o) => o.mine);
    return { ...poll, options, voters: poll.voters + Number(answers.length > 0) - Number(before) };
}

/** What a new message answers: the message it quotes, or the one that started its thread. */
export function related({ replyTo, thread }: Draft): Partial<Message> {
    const of = thread?.first ?? replyTo;
    return {
        ...(of ? { replyTo: { id: of.id, senderName: of.senderName, text: previewOf(of, false) } } : {}),
        ...(thread ? { thread: thread.first.id } : {}),
    };
}
