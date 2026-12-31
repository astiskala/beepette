/** @file New chats in the demo. Each network allows what its bridge declares, with invented people to find. */

import { groupProblem, lookupFor, type GroupLimits, type Reachable, type Ways } from "../domain/newChats.ts";
import type { Chat } from "../domain/types.ts";
import type { Starter } from "../source/source.ts";
import { started } from "./changes.ts";
import { faceOf, people as participants } from "./invented.ts";

/** What each account allows. Discord is left out, to show an account that takes none. */
const ALLOWS: Record<string, { ways: Ways; group?: GroupLimits }> = {
    "whatsapp-1": { ways: { phone: true }, group: { least: 1, name: { required: false, least: 0, most: 100 } } },
    "whatsapp-2": { ways: { phone: true }, group: { least: 1, name: { required: false, least: 0, most: 100 } } },
    "signal-1": {
        ways: { phone: true, username: true },
        group: { least: 1, name: { required: true, least: 0, most: 32 } },
    },
    "telegram-1": {
        ways: { phone: true, username: true, search: true },
        group: { least: 1, most: 200, name: { required: true, least: 0, most: 255 } },
    },
    "messages-1": { ways: { anyPhone: true }, group: { least: 2, name: { required: false, least: 0 } } },
    "messenger-1": { ways: { search: true }, group: { least: 2, most: 250 } },
    "instagram-1": { ways: { search: true }, group: { least: 2, most: 250 } },
    "linkedin-1": { ways: { search: true }, group: { least: 2, name: { required: true, least: 0, most: 300 } } },
};
/** Invented people who aren't in any chat, with a number from the range kept for fiction. */
const ELSEWHERE = [
    { name: "Maren Holt", detail: "+15550100", username: "maren" },
    { name: "Teo Marchetti", detail: "+15550101", username: "teo" },
];

/** What the demo's new chats need from it. */
interface Host {
    chats: () => Chat[];
    /** Adds a chat, made with a number that no other has, and returns its id. */
    add: (make: (n: number) => Chat) => string;
}

/** Someone as the demo names them, which is also their id. */
const reachable = (name: string, detail?: string): Reachable => ({
    id: participants(name).find((p) => p.role === "person")?.id ?? name,
    name,
    picture: faceOf(name),
    ...(detail ? { detail } : {}),
});

/** The accounts where the demo can start chats. */
export const startersIn = ({ chats, add }: Host): Starter[] =>
    Object.entries(ALLOWS).map(([accountId, { ways, group }]) => {
        const route = { state: "clear" as const, accountId };
        const here = () =>
            chats().filter((c) => c.route.state === "clear" && c.route.accountId === accountId && !c.aside);
        const withChat = (p: Reachable): Reachable => {
            const chat = here().find((c) => !c.group && c.participants.some((x) => x.id === p.id));
            return chat ? { ...p, chatId: chat.id } : p;
        };
        return {
            accountId,
            ways,
            ...(group ? { group } : {}),
            people: () => {
                const known = here().flatMap((c) =>
                    c.participants
                        .filter((p) => p.role === "person")
                        .map((p) => reachable(p.name, c.group ? `In ${c.name}` : undefined)),
                );
                const contacts = ways.phone ? [reachable("Maren Holt", "+15550100")] : [];
                const people = [...new Map([...known, ...contacts].map((p) => [p.id, withChat(p)])).values()];
                return Promise.resolve({
                    people: people.toSorted((a, b) => a.name.localeCompare(b.name)),
                    complete: true,
                });
            },
            find: (typed) => {
                const { exact, like } = lookupFor(typed, ways);
                const found = ELSEWHERE.filter(
                    (p) =>
                        p.detail === exact ||
                        p.username === exact?.replace("@", "") ||
                        (like && p.name.toLowerCase().includes(like.toLowerCase())),
                );
                return Promise.resolve(found.map((p) => withChat(reachable(p.name, p.detail))));
            },
            start: (person) =>
                Promise.resolve(
                    withChat(person).chatId ?? add((n) => started(`direct-${n}`, person.name, route, [person.name])),
                ),
            create: (name, people) => {
                const reason = group && groupProblem(group, name, people.length);
                if (reason) return Promise.resolve({ kind: "refused", reason });
                const names = people.map((p) => p.name);
                const chatId = add((n) => started(`group-${n}`, name.trim() || names.join(", "), route, names, true));
                return Promise.resolve({ kind: "made", chatId, shown: true, missing: [] });
            },
        };
    });
