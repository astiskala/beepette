/** @file Starts a chat with one member of a group, or finds the one there is. */

import type { Room } from "matrix-js-sdk";
import { newDirect } from "../beeper/formats.ts";
import { directWith, personIn } from "../domain/direct.ts";
import type { Chat } from "../domain/types.ts";
import { Unseen } from "../source/source.ts";
import type { At } from "./chatSettings.ts";
import { during } from "./merges.ts";
import { untilSeen } from "./patience.ts";
import * as rooms from "./rooms.ts";
import { Blocked, isEncrypted, UNSURE } from "./writer.ts";

/** How long to wait for the new chat, in milliseconds. The network may have to look the person up first. */
const PATIENCE = 45_000;
/**
 * The reason for leaving that is no refusal. The bridge swaps one address of a person for another this way, and goes
 * on.
 */
const REDIRECTED = /redirected/i;

/** What starting a chat needs, besides the group it starts from. */
export interface Among extends At {
    /** Every chat, as it is now. */
    chats: () => Chat[];
}

/** The server part of an id. */
const serverOf = (id: string): string => id.slice(id.indexOf(":") + 1);

/**
 * Finds the chat there is already with this person on this account. Chats show who is in them only once their members
 * are loaded, so the likely ones are looked at first.
 */
async function existing({ client, chats }: Among, from: Chat, personId: string, name: string, here: rooms.Place) {
    const likely = chats().flatMap((c) => {
        const room = client.getRoom(c.id);
        const maybe = c.name === name || c.participants.some((p) => p.id === personId);
        return room && !c.group && maybe && isSame(rooms.placeOf(room), here) ? [{ c, room }] : [];
    });
    await Promise.all(likely.map(({ room }) => room.loadMembersIfNeeded()));
    const inside = likely.map(({ c, room }) => {
        const bot = rooms.bridgesOf(room)[0]?.bot;
        return { ...c, participants: rooms.participantsOf(room, client.getSafeUserId(), bot ? [bot] : []) };
    });
    return directWith(inside, from, personId)?.id;
}

/** Whether a chat is on the account that was asked for. Some bridges name the account only in direct chats. */
const isSame = (place: rooms.Place | undefined, here: rooms.Place): boolean =>
    place?.accountId === here.accountId && (!place.login || !here.login || place.login === here.login);

/** The person's accounts on this network, as far as the chats name them. */
function loginsOn({ client, chats }: Among, here: rooms.Place): Set<string> {
    return new Set(
        chats().flatMap((c) => {
            const room = client.getRoom(c.id);
            const place = room && rooms.placeOf(room);
            return place?.accountId === here.accountId && place.login ? [place.login] : [];
        }),
    );
}

const SEVERAL = "You have more than one account on this network, so start this chat in Beeper.";

/**
 * Whether the network refused the new chat. A person who leaves again was a no. The bridge says why in a notice, and
 * names the chat if there is one already.
 */
function turnedDown(room: Room, personId: string, chats: Chat[]): { chat?: string } | undefined {
    const member = room.getMember(personId);
    const reason: unknown = member?.events.member?.getContent().reason;
    if (member?.membership !== "leave" || (typeof reason === "string" && REDIRECTED.test(reason))) return undefined;
    const said = room
        .getLiveTimeline()
        .getEvents()
        .filter((e) => e.getSender() === personId && e.getType() === "m.room.message")
        .map((e) => String(e.getContent().body));
    const chat = chats.find((c) => c.id !== room.roomId && said.some((words) => words.includes(c.id)))?.id;
    return chat ? { chat } : {};
}

/** Takes away a room that didn't become a chat. */
async function giveUp({ client, guard }: At, id: string): Promise<void> {
    const tidy = (step: "leave" | "forget") =>
        during(guard, `${step} ${id}`, () => (step === "leave" ? client.leave(id) : client.forget(id)));
    await tidy("leave")
        .then(() => tidy("forget"))
        .catch(() => undefined);
}

/** Makes a new chat with one person, at least as private as the one it starts from. */
async function make({ client, guard, room }: At, personId: string, stop: () => string | undefined): Promise<string> {
    // The new chat must be no less private than the one it comes from.
    const encrypted = await isEncrypted(client, room);
    if (encrypted === undefined) throw new Blocked(UNSURE);
    guard.starting.set(personId, stop);
    try {
        return (await client.createRoom(newDirect(personId, encrypted))).room_id;
    } finally {
        guard.starting.delete(personId);
    }
}

/**
 * Opens a chat with someone from a group: a new room that invites them, which the bridge turns into the chat. Nothing
 * is sent to them. https://github.com/mautrix/go/blob/main/bridgev2/matrixinvite.go (`handleGhostDMInvite`)
 */
export async function startChat(at: Among, personId: string): Promise<string> {
    const { client, room, known, chats, subscribe } = at;
    const here = rooms.placeOf(room);
    const bot = rooms.bridgesOf(room)[0]?.bot;
    const stop = (): string | undefined => {
        const now = personIn(known, personId) && room.getMember(personId)?.membership === "join";
        if (!now || !known) return "They aren't in this chat any more.";
        // The people a bridge speaks for live on the same server as its bot.
        if (!here || !bot || serverOf(bot) !== serverOf(personId)) return "Beepette can't write to them on their own.";
        return rooms.samePlace(rooms.placeOf(room), here) ? undefined : "This chat's network changed.";
    };
    const reason = stop();
    if (reason || !known || !here) throw new Blocked(reason ?? "This chat is gone.");
    const logins = loginsOn(at, here);
    if (logins.size > 1 && !here.login) throw new Blocked(SEVERAL);
    const mine = { ...here, login: here.login ?? [...logins][0] ?? null };
    const old = await existing(at, known, personId, room.getMember(personId)?.rawDisplayName ?? "", mine);
    if (old) return old;
    // The bridge picks one of the accounts by itself, so it could be the wrong one.
    if (logins.size > 1) throw new Blocked(SEVERAL);

    const id = await make(at, personId, stop);
    let found: string | undefined;
    try {
        await untilSeen(
            subscribe,
            () => {
                const made = client.getRoom(id);
                const no = made && turnedDown(made, personId, chats());
                if (no && !no.chat) throw new Blocked("The network didn't start this chat.");
                found = no?.chat ?? (made && isReady(made, mine, chats()) ? id : undefined);
                return found !== undefined;
            },
            PATIENCE,
        );
    } catch (e) {
        await giveUp(at, id);
        throw e instanceof Unseen ? new Blocked("Beeper didn't set up this chat in time. Try it in Beeper.") : e;
    }
    if (found !== id) await giveUp(at, id);
    return found ?? id;
}

/** Whether the new chat can be used: it is shown, and recorded by the bridge on the network it was asked on. */
const isReady = (made: Room, here: rooms.Place, chats: Chat[]): boolean =>
    isSame(rooms.placeOf(made), here) && chats.some((c) => c.id === made.roomId && c.route.state === "clear");
