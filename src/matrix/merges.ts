/**
 * @file The requests that make, change and end a merged chat, which is a Matrix room that lists its chats, and those
 * that change which chats a label lists in the same way. The rules about when that is allowed are in merging.ts.
 */

import type { MatrixClient } from "matrix-js-sdk";
import {
    isFamiliarLabel,
    isFamiliarMerge,
    linkedChild,
    mergedMembers,
    newMerge,
    obj,
    unlinkedChild,
    type Json,
    type StateRecord,
} from "../beeper/formats.ts";
import { during, type GuardState } from "./guard.ts";
import { raw } from "./rawClient.ts";
import { Blocked, isCutOff } from "./writer.ts";

const CHILD = "m.space.child";
/** Beeper reads this many chats from one merged chat. */
const MOST = 16;
/** The server writes these itself when a room is made. */
const AUTOMATIC = [
    "m.room.create",
    "m.room.member",
    "m.room.power_levels",
    "m.room.join_rules",
    "m.room.history_visibility",
    "m.room.guest_access",
];

/** A state event to put in a new merged chat. */
export type NewRecord = Omit<StateRecord, "sender">;

/** Reads a room's records from the server, because another app may have changed it since the last sync. */
const recordsOf = async (client: MatrixClient, id: string): Promise<StateRecord[]> =>
    (await client.roomState(id)).map((e) => ({
        type: e.type,
        key: e.state_key,
        sender: e.sender,
        content: obj(e.content),
    }));

/** Reads a merged chat's records. Throws if its form is unfamiliar. */
async function current(client: MatrixClient, id: string): Promise<StateRecord[]> {
    const state = await recordsOf(client, id);
    if (!isFamiliarMerge(state, client.getSafeUserId())) {
        throw new Blocked("This merged chat is in a form Beepette doesn't know, so it was left alone.");
    }
    return state;
}

/** The record that links a chat to a merged one, or to a label. */
const childOf = (state: StateRecord[], chatId: string): Json =>
    state.find((e) => e.type === CHILD && e.key === chatId)?.content ?? {};
/** The chats that a merged one or a label holds. */
const membersIn = (state: StateRecord[]): string[] =>
    mergedMembers(state.filter((e) => e.type === CHILD).map((e) => ({ id: e.key, content: e.content })));

/** A record as text that can be compared. The server may return the fields in another order. */
const text = (v: Json): string =>
    JSON.stringify(v, (_key, x: unknown) =>
        x && typeof x === "object" && !Array.isArray(x)
            ? Object.fromEntries(Object.entries(x).toSorted(([a], [b]) => (a < b ? -1 : 1)))
            : x,
    );

/**
 * The records of a new merged chat. Without a name, apps call it after its first chat. Without a picture, Beeper shows
 * initials.
 */
export function describe(client: MatrixClient, name: string, chatIds: string[], picture?: string): NewRecord[] {
    if (chatIds.length < 2) throw new Blocked("Choose at least two chats to merge.");
    if (chatIds.length > MOST) throw new Blocked(`A merged chat can hold up to ${MOST} chats.`);
    return [
        ...(name ? [{ type: "m.room.name", key: "", content: { name } }] : []),
        ...(picture ? [{ type: "m.room.avatar", key: "", content: { url: picture } }] : []),
        ...chatIds.map((key) => ({ type: CHILD, key, content: linkedChild({}, client.getDomain() ?? "") })),
    ];
}

/** Makes the room of a merged chat. If no answer comes it may exist all the same, so the error says that. */
export async function create(client: MatrixClient, guard: GuardState, records: NewRecord[]): Promise<string> {
    try {
        const { room_id } = await during(guard.merging, "create", () => client.createRoom(newMerge(records)));
        return room_id;
    } catch (e) {
        if (isCutOff(e)) {
            throw new Blocked("Beeper didn't answer, so it may have been made. Wait a moment before you try again.");
        }
        throw e;
    }
}

/** Writes the record that links or unlinks a chat, and allows only that one request. */
const putChild = (client: MatrixClient, guard: GuardState, id: string, chatId: string, content: Json) =>
    during(guard.merging, `child ${id} ${chatId}`, () => raw(client).sendStateEvent(id, CHILD, content, chatId));

/** Throws if no more chat fits, or none can be taken out. */
function checkSize(members: string[], adding: boolean): void {
    if (!adding && members.length < 3) throw new Blocked("A merged chat needs at least two chats. Split it instead.");
    if (adding && members.length >= MOST) throw new Blocked(`A merged chat can hold up to ${MOST} chats.`);
}

/** Adds a chat or takes one out. Returns a way back to the exact record there was before. */
export async function setMember(
    client: MatrixClient,
    guard: GuardState,
    id: string,
    chatId: string,
    inside: boolean,
): Promise<() => Promise<void>> {
    const state = await current(client, id);
    const members = membersIn(state);
    if (members.includes(chatId) === inside) return () => Promise.resolve();
    checkSize(members, inside);
    const before = childOf(state, chatId);
    const after = inside ? linkedChild(before, client.getDomain() ?? "") : unlinkedChild(before);
    await putChild(client, guard, id, chatId, after);
    return async () => {
        const now = await current(client, id);
        if (text(childOf(now, chatId)) !== text(after)) throw new Blocked("The merged chat changed in the meantime.");
        checkSize(membersIn(now), !inside);
        await putChild(client, guard, id, chatId, before);
    };
}

/** Puts a chat under a label that exists, or takes it out. */
export async function setLabel(
    client: MatrixClient,
    guard: GuardState,
    id: string,
    chatId: string,
    on: boolean,
): Promise<void> {
    const state = await recordsOf(client, id);
    if (!isFamiliarLabel(state, client.getSafeUserId())) {
        throw new Blocked("This label is in a form Beepette doesn't know, so it was left alone.");
    }
    if (membersIn(state).includes(chatId) === on) return;
    const before = childOf(state, chatId);
    const after = on ? linkedChild(before, client.getDomain() ?? "") : unlinkedChild(before);
    await putChild(client, guard, id, chatId, after);
}

/** Leaves the merged chat's own room, which ends it. Returns what is needed to make it again. */
export async function end(client: MatrixClient, guard: GuardState, id: string): Promise<NewRecord[]> {
    const state = await current(client, id);
    await during(guard.merging, `leave ${id}`, () => client.leave(id));
    // Once left, the merged chat is gone. Forgetting only tidies up.
    await during(guard.merging, `forget ${id}`, () => client.forget(id)).catch(() => undefined);
    return state
        .filter((e) => !AUTOMATIC.includes(e.type) && !(e.type === CHILD && !("via" in e.content)))
        .map(({ type, key, content }) => ({ type, key, content }));
}
