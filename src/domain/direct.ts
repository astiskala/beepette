/** @file Finds people across the chats of one account, to write to them directly or add them to a group. */

import { byName, hasName } from "./newChats.ts";
import { BEEPER, type Chat, type Participant } from "./types.ts";

/** The account a chat goes through. Undefined when that isn't certain. */
const accountOf = (chat: Chat): string | undefined => (chat.route.state === "clear" ? chat.route.accountId : undefined);

/**
 * Whether someone in this chat can be written to on their own without a chat there already. A bridge sets one up. On
 * Beeper itself they would first have to accept an invitation, which Beepette doesn't handle.
 */
export const canStart = (from: Chat): boolean => {
    const account = accountOf(from);
    return account !== undefined && account !== BEEPER;
};

/** The chat with only this person on the same account, if there is one. */
export const directWith = (chats: Chat[], from: Chat, personId: string): Chat | undefined =>
    chats.find(
        (c) =>
            !c.group &&
            accountOf(c) !== undefined &&
            accountOf(c) === accountOf(from) &&
            c.participants.some((p) => p.id === personId && p.role === "person"),
    );

/** People from the person's other chats on the same account who aren't in this group yet, by name. */
export function peopleToAdd(chats: Chat[], group: Chat): Participant[] {
    const here = accountOf(group);
    if (here === undefined) return [];
    const inside = new Set(group.participants.map((p) => p.id));
    const known = chats
        .filter((c) => accountOf(c) === here)
        .flatMap((c) => c.participants)
        .filter((p) => p.role === "person" && !inside.has(p.id));
    return [...new Map(known.map((p) => [p.id, p])).values()].toSorted((a, b) => a.name.localeCompare(b.name));
}

/** The person behind a name in a group, if they can be written to on their own. */
export const personIn = (group: Chat | undefined, id: string): Participant | undefined =>
    group?.group && accountOf(group) !== undefined
        ? group.participants.find((p) => p.id === id && p.role === "person")
        : undefined;

/** People without a direct chat, once per account. Keep the group that identifies each person to the bridge. */
export function newContacts(chats: Chat[]): { from: Chat; person: Participant }[] {
    const seen = new Set<string>();
    const contacts: { from: Chat; person: Participant }[] = [];
    // Count existing chats even when hidden, so starting a chat can't reveal one.
    for (const group of [false, true]) {
        for (const from of chats) {
            const account = accountOf(from);
            if (from.group !== group || account === undefined || (group && (from.aside || !canStart(from)))) continue;
            for (const person of from.participants) {
                if (person.role !== "person" || !hasName(person)) continue;
                const key = JSON.stringify([account, person.id]);
                if (seen.has(key)) continue;
                seen.add(key);
                if (group) contacts.push({ from, person });
            }
        }
    }
    return contacts.toSorted((a, b) => byName(a.person, b.person));
}
