/** @file Changes to a group that everyone in it sees, and deleting a chat. */

import { DELETE_CHAT } from "../beeper/formats.ts";
import type { GroupRules } from "../domain/types.ts";
import type { GroupChange } from "../source/source.ts";
import { isDone, put, refused, type At } from "./chatSettings.ts";
import { untilSeen } from "./patience.ts";
import * as rooms from "./rooms.ts";
import { Blocked, signal } from "./writer.ts";

/**
 * How long to wait for a deletion in milliseconds. Leaving a group and deleting its messages takes some networks a
 * while.
 */
const PATIENCE = 45_000;

/** Whether the group still allows a change, going by what the bridge says then. */
const offers = (at: At, rule: keyof GroupRules) => () =>
    refused(at, () => rooms.capabilitiesOf(at.room).group?.[rule] === true);

/** Changes a group's name, its description or both, for everyone in it. */
export async function editGroup(at: At, { name, about }: GroupChange): Promise<void> {
    const { room } = at;
    if (name !== undefined) {
        await put(at, {
            type: "m.room.name",
            content: { name },
            stop: offers(at, "name"),
            isThere: () => rooms.stateOf(room, "m.room.name")[0]?.getContent().name === name,
        });
    }
    if (about !== undefined) {
        await put(at, {
            type: "m.room.topic",
            content: { topic: about },
            stop: offers(at, "about"),
            isThere: () => (rooms.aboutOf(room).about ?? "") === about,
        });
    }
}

/** Adds someone to a group, or takes them out. The network tells the group. */
export async function setMember(at: At, personId: string, inside: boolean): Promise<void> {
    const { room, known } = at;
    const membership = inside ? "invite" : "leave";
    const isIn = () => ["join", "invite"].includes(room.getMember(personId)?.membership ?? "leave");
    if (!inside && !known?.participants.some((p) => p.id === personId && p.role === "person")) {
        throw new Blocked("This person isn't in this group.");
    }
    if (isIn() === inside) return;
    await put(at, {
        type: "m.room.member",
        person: personId,
        content: { membership },
        stop: offers(at, inside ? "add" : "remove"),
        isThere: () => isIn() === inside,
    });
}

/**
 * Deletes a chat for the person, and leaves it first if it is a group. The other people keep it. The bridge then takes
 * the room away. https://github.com/mautrix/go/blob/main/bridgev2/portal.go (`handleMatrixDeleteChat`)
 */
export async function deleteChat(at: At): Promise<void> {
    const { client, guard, room, subscribe } = at;
    const stop = () => refused(at, () => rooms.capabilitiesOf(room).deleteChat === true);
    const content = rooms.bridgesOf(room)[0]?.request ? { from_message_request: true } : {};
    const id = await signal(client, guard, room.roomId, DELETE_CHAT, content, stop);
    await untilSeen(subscribe, () => room.getMyMembership() !== "join" || isDone(room, id), PATIENCE);
}
