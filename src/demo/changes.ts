/** @file Changes to the invented chats. Each takes what is shown and gives what to show next. */

import { rearranged } from "../domain/pins.ts";
import { previewOf } from "../domain/preview.ts";
import { progressOf } from "../domain/standing.ts";
import type { Chat, Message, Poll } from "../domain/types.ts";
import type { Draft, Snapshot } from "../source/source.ts";
import { FULL, people } from "./invented.ts";

/** Puts these pinned chats in this order. */
export function arranged(snap: Snapshot, ids: string[]): Snapshot {
    const members = (id: string) => snap.merged.find((m) => m.id === id)?.chatIds ?? [id];
    const pinned = snap.chats
        .filter((c) => c.pinOrder !== undefined)
        .toSorted((a, b) => (a.pinOrder ?? 0) - (b.pinOrder ?? 0))
        .map((c) => c.id);
    const places = new Map(rearranged(pinned, ids.flatMap(members)).map((id, i) => [id, i]));
    const chats = snap.chats.map((c) =>
        c.pinOrder === undefined ? c : { ...c, pinOrder: places.get(c.id) ?? c.pinOrder },
    );
    return { ...snap, chats };
}

/** Adds a chat to the merged chat or label with this id, or takes it out. Others stay as they are. */
export const linked =
    (id: string, chatId: string, inside: boolean) =>
    <T extends { id: string; chatIds: string[] }>(list: T): T => {
        const others = list.chatIds.filter((x) => x !== chatId);
        return list.id === id ? { ...list, chatIds: inside ? [...others, chatId] : others } : list;
    };

/** Puts a chat under a label, or takes it out. */
export const labelled = (snap: Snapshot, labelId: string, chatId: string, on: boolean): Snapshot => ({
    ...snap,
    labels: (snap.labels ?? []).map(linked(labelId, chatId, on)),
});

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

/** A chat with how far its last message came. The list can also show a reaction, which has nothing to tell. */
export function followed(chat: Chat, last: Message | undefined): Chat {
    const next = { ...chat };
    delete next.progress;
    const progress = last && chat.preview === previewOf(last, chat.group) ? progressOf(last) : undefined;
    return progress ? { ...next, progress } : next;
}

/** A new chat with one member of a group. */
export const direct = (id: string, { route, capabilities }: Chat, person: Chat["participants"][number]): Chat => ({
    ...started(id, person.name, route, [person.name]),
    capabilities,
    ...(person.picture ? { picture: person.picture } : {}),
});

/** A new chat without messages. */
export const started = (id: string, name: string, route: Chat["route"], names: string[], group = false): Chat => ({
    id,
    name,
    route,
    capabilities: FULL,
    group,
    participants: people(...names),
    preview: "",
    archived: false,
    lowPriority: false,
    muted: false,
    unread: 0,
    markedUnread: false,
    mentions: 0,
    lastActivity: Date.now(),
    lastMessage: "none",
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

/** A message with the person's reaction added or taken back. */
export function reacted(m: Message, key: string, on: boolean): Message {
    const list = m.reactions ?? [];
    const old = list.find((r) => r.key === key) ?? { key, label: key, count: 0, mine: false };
    const by = [...(old.by?.filter((name) => name !== "You") ?? []), ...(on ? ["You"] : [])];
    const next = { ...old, count: old.count + Number(on) - Number(old.mine), mine: on, by };
    const others = list.filter((r) => r.key !== key);
    return { ...m, reactions: next.count ? [...others, next] : others };
}
