/** @file Changes to a chat that its network carries out, and that the other people in it can notice. */

import type { MatrixClient, Room } from "matrix-js-sdk";
import { ACCEPT, routeOf, TIMER, timerContent, type Json } from "../beeper/formats.ts";
import { blockedReason } from "../domain/route.ts";
import type { Chat, ChatTimer } from "../domain/types.ts";
import { Unseen } from "../source/source.ts";
import { settingOf, type GuardState } from "./guard.ts";
import { deliveryIn } from "./messages.ts";
import { untilSeen } from "./patience.ts";
import { raw, type SettingType } from "./rawClient.ts";
import * as rooms from "./rooms.ts";
import { Blocked, react, signal } from "./writer.ts";

/** Where a change is made, and what it needs to know and to reach. */
export interface At {
    client: MatrixClient;
    guard: GuardState;
    room: Room;
    known: Chat | undefined;
    subscribe: (listener: () => void) => () => void;
}

const NOT_ALLOWED = "This chat's network doesn't allow that, or not any more.";

/**
 * Why a chat can't be changed this way, if there is a reason. Asked again as the request leaves, going by what the
 * bridge says then.
 */
export function refused({ room, known }: At, offered: () => boolean): string | undefined {
    if (!known) return "This chat is gone.";
    const blocked = blockedReason({ ...known, route: routeOf(rooms.bridgesOf(room)) });
    return blocked ?? (offered() ? undefined : NOT_ALLOWED);
}

/** What the bridge says became of an event. Throws if that went wrong. */
export function isDone(room: Room, id: string): boolean {
    const { delivery, problem } = deliveryIn(room, id);
    if (delivery === "unknown") throw new Blocked(problem ?? "The network didn't answer in time.");
    if (delivery === "failed") throw new Blocked(problem ?? "The network turned it down.");
    return delivery === "sent" || delivery === "delivered";
}

/** Whether the bridge says that the person hasn't accepted this chat yet. */
const isRequest = (room: Room): boolean => rooms.bridgesOf(room)[0]?.request === true;

/** Accepts someone who wrote for the first time. Done once the bridge no longer calls the chat a request. */
export async function acceptRequest(at: At): Promise<void> {
    const { client, guard, room, subscribe } = at;
    // Accepted already, perhaps on another device.
    if (!isRequest(room)) return;
    const stop = () => refused(at, () => isRequest(room) && rooms.capabilitiesOf(room).requests?.button === true);
    const id = await signal(client, guard, room.roomId, ACCEPT, {}, stop);
    await untilSeen(subscribe, () => {
        isDone(room, id);
        return !isRequest(room);
    });
}

/** Whether the network offers this timer. Turning timers off fits wherever they exist. */
const fits = (room: Room, timer: ChatTimer | undefined): boolean => {
    const { timers } = rooms.capabilitiesOf(room);
    return (
        !!timers &&
        (!timer || (timers.from.includes(timer.from) && (timers.seconds?.includes(timer.seconds) ?? timer.seconds > 0)))
    );
};

/** One setting of a chat, kept as a Matrix state event. */
interface Setting {
    type: SettingType;
    /** Whose membership it is, for that kind of setting. */
    person?: string;
    content: Json;
    /** Whether it may be written, asked again as it leaves. */
    stop: () => string | undefined;
    /** Whether the chat holds it now. */
    isThere: () => boolean;
}

/** Writes a setting and waits for the network's answer. The bridge puts the old one back if the network refuses. */
export async function put(at: At, { type, person = "", content, stop, isThere }: Setting): Promise<void> {
    const { client, guard, room, subscribe } = at;
    const reason = stop();
    if (reason) throw new Blocked(reason);
    const key = settingOf(room.roomId, type, person);
    guard.setting.set(key, stop);
    let id: string;
    try {
        ({ event_id: id } = await raw(client).sendStateEvent(room.roomId, type, content, person));
    } finally {
        guard.setting.delete(key);
    }
    await untilSeen(subscribe, () => isDone(room, id)).catch((e: unknown) => {
        // A bridge that says nothing isn't a refusal, as long as the setting is there.
        if (!(e instanceof Unseen) || !isThere()) throw e;
    });
}

/** Sets when new messages disappear, or stops that. */
export const setTimer = (at: At, timer: ChatTimer | undefined): Promise<void> =>
    put(at, {
        type: TIMER,
        content: timerContent(timer),
        stop: () => refused(at, () => fits(at.room, timer)),
        isThere: () => {
            const now = rooms.aboutOf(at.room).timer;
            return now?.seconds === timer?.seconds && now?.from === timer?.from;
        },
    });

/** Reacts, and says so if the network turns it down. Without that the emoji would go away with no word. */
export async function addReaction(at: At, messageId: string, key: string, stop: () => string | undefined) {
    const { client, guard, room, subscribe } = at;
    const id = await react(client, guard, room.roomId, messageId, key, stop);
    await untilSeen(subscribe, () => isDone(room, id)).catch((e: unknown) => {
        // Not every network reports on reactions.
        if (!(e instanceof Unseen)) throw e;
    });
}
