/** @file Changes to a group that everyone in it sees, and deleting a chat. */

import { MatrixError } from "matrix-js-sdk";
import type { GroupRules } from "../domain/types.ts";
import { Unseen, type GroupChange } from "../source/source.ts";
import { viewChat } from "./bridgeCalls.ts";
import { isDone, put, refused, type At } from "./chatSettings.ts";
import { bridgeAddress } from "./guard.ts";
import { untilSeen } from "./patience.ts";
import * as rooms from "./rooms.ts";
import { Blocked, requestDeletion } from "./writer.ts";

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

/** How long to wait for a bridge to bring the rights in a chat up to date, in milliseconds. */
const REFRESH = 15_000;

const NO_RIGHT = "Beeper didn't allow it. Leave it in the network's own app, or try again tomorrow.";

/**
 * Gets the right to delete a chat from its bridge. Chats keep the rights they had until the bridge looks at them again,
 * and Telegram's bridge only lately began to give this one to members. It looks again, once a day at most, when it
 * hears that the person views the chat.
 */
async function refreshRights({ client, guard, room, subscribe }: At, stop: () => string | undefined): Promise<void> {
    const name = rooms.bridgesOf(room)[0]?.places.at(-1);
    const prefix = name === undefined ? undefined : bridgeAddress(name);
    if (!prefix) return;
    const given = untilSeen(subscribe, () => rooms.mayDelete(room), REFRESH);
    const asked = viewChat({ client, guard, prefix, stop }, room.roomId).then(
        () => given,
        (e: unknown) => {
            if (e instanceof Blocked) throw e;
            // Not every bridge can do this. After any other error it may have begun, so the wait goes on.
            return e instanceof MatrixError && (e.httpStatus ?? 500) < 500 ? undefined : given;
        },
    );
    // Without the right, the server still decides about the deletion.
    await Promise.race([given, asked]).catch((e: unknown) => {
        if (!(e instanceof Unseen)) throw e;
    });
}

/**
 * Deletes a chat for the person, and leaves it first if it is a group. The other people keep it. The bridge then takes
 * the room away. https://github.com/mautrix/go/blob/main/bridgev2/portal.go (`handleMatrixDeleteChat`)
 */
export async function deleteChat(at: At): Promise<void> {
    const { client, guard, room, subscribe } = at;
    const stop = () => refused(at, () => rooms.capabilitiesOf(room).deleteChat === true);
    const content = rooms.bridgesOf(room)[0]?.request ? { from_message_request: true as const } : {};
    const reason = stop();
    if (reason) throw new Blocked(reason);
    if (!rooms.mayDelete(room)) await refreshRights(at, stop);
    const id = await requestDeletion(client, guard, room.roomId, content, stop).catch((e: unknown) => {
        throw e instanceof MatrixError && e.errcode === "M_FORBIDDEN" ? new Blocked(NO_RIGHT) : e;
    });
    await untilSeen(subscribe, () => room.getMyMembership() !== "join" || isDone(room, id), PATIENCE);
}
