/**
 * @file Asks a bridge what new chats its network allows, who can be reached there, and to make a chat. The formats are
 * those of the bridges' own API, and docs/protocol.md has their sources. Answers are read as untrusted.
 */

import { Method, type MatrixClient } from "matrix-js-sdk";
import { num, obj, str, type Json } from "../beeper/formats.ts";
import type { GroupLimits, Reachable, Ways } from "../domain/newChats.ts";
import { during, type BridgeCall, type Check, type GuardState } from "./guard.ts";
import { Blocked } from "./writer.ts";

/** How long a bridge may take to read something, in milliseconds. */
const READING = 20_000;
/** How long it may take to find someone or to make a chat, in milliseconds. It asks the network first. */
const ASKING = 60_000;

/** One login to a network, and the bridge that holds it. */
export interface Desk {
    client: MatrixClient;
    guard: GuardState;
    /** The address of the bridge. */
    prefix: string;
    /** Which of the person's accounts there. Always sent, because the bridge would pick one by itself. */
    login: string;
    /** Why nothing may be asked for this login any more. Checked as each request leaves. */
    stop: Check;
}

/** Whose request it is, as every request to a bridge says. */
const asker = (client: MatrixClient, login?: string) => ({
    user_id: client.getSafeUserId(),
    ...(login === undefined ? {} : { login_id: login }),
});

/** A bridge can refuse the session for reasons of its own, which must not sign this browser out. */
const APART = { inhibitLogoutEmit: true };

/** Reads something from a bridge. */
const read = (client: MatrixClient, prefix: string, path: string, login?: string, patience = READING): Promise<Json> =>
    client.http.authedRequest<Json>(Method.Get, path, asker(client, login), undefined, {
        ...APART,
        prefix,
        localTimeoutMs: patience,
    });

/** Asks a bridge to do something, once. The guard lets out only exactly this request. */
async function ask(
    { client, guard, prefix, login, stop }: Omit<Desk, "login"> & { login?: string },
    path: string,
    body?: Json,
): Promise<Json> {
    // Stopped here, it certainly wasn't asked. A request that is cut off later leaves that open.
    const reason = stop() ?? (navigator.onLine ? undefined : "Can't reach Beeper.");
    if (reason) throw new Blocked(reason);
    const query = asker(client, login);
    const call: BridgeCall = {
        path: prefix + path,
        query: client.http.getUrl(path, query, prefix).search,
        body: body && JSON.stringify(body),
        stop,
    };
    return during(guard.bridging, call, () =>
        client.http.authedRequest<Json>(Method.Post, path, query, body, { ...APART, prefix, localTimeoutMs: ASKING }),
    );
}

/** What a network allows for new chats. */
export interface Allows {
    ways?: Ways;
    group?: GroupLimits;
}

/** Reads what a bridge's network allows for new chats. */
export const allowsOf = async (client: MatrixClient, prefix: string): Promise<Allows & { contacts: boolean }> =>
    allowsFrom(await read(client, prefix, "/capabilities"));

/** Reads the answer of `/capabilities`. What a bridge doesn't mention isn't there. */
export function allowsFrom(answer: Json): Allows & { contacts: boolean } {
    const can = obj(answer.resolve_identifier);
    const group = groupFrom(obj(answer.group_creation).group);
    const ways: Ways = {
        phone: can.lookup_phone === true,
        anyPhone: can.any_phone === true,
        email: can.lookup_email === true,
        username: can.lookup_username === true,
        search: can.search === true,
    };
    return {
        contacts: can.contact_list === true,
        ...(can.create_dm === true ? { ways } : {}),
        ...(group ? { group } : {}),
    };
}

/** The fields of a new group that Beepette fills in. */
const FILLED = ["name", "participants"];

/** What an ordinary group needs, or nothing if it can't be made or needs something that Beepette doesn't ask for. */
function groupFrom(spec: unknown): GroupLimits | undefined {
    const fields = obj(spec);
    const [name, people] = [obj(fields.name), obj(fields.participants)];
    const beyond = Object.entries(fields).some(([key, field]) => !FILLED.includes(key) && obj(field).required === true);
    if (people.allowed !== true || beyond || (name.required === true && name.allowed !== true)) return undefined;
    return {
        least: Math.max(1, num(people.min_length) ?? 0),
        ...most(people.max_length),
        ...(name.allowed === true
            ? { name: { required: name.required === true, least: num(name.min_length) ?? 0, ...most(name.max_length) } }
            : {}),
    };
}

/** The upper end of a length. Bridges leave it out, or say zero, when there is none. */
const most = (length: unknown): { most?: number } => {
    const n = num(length);
    return n ? { most: n } : {};
};

/** The accounts that the person has on a bridge. */
export async function loginsOf(client: MatrixClient, prefix: string): Promise<string[]> {
    const { login_ids: ids } = await read(client, prefix, "/logins");
    return Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : [];
}

/** The kinds of address that mean something to a person. Others hold a network's internal numbers. */
const READABLE = /^(?:tel|mailto|signal|telegram|twitter|instagram):(.+)$/;

/** Reads the people in an answer. Someone without an id can't be written to, so they are left out. */
function peopleFrom(list: unknown): Reachable[] {
    return (Array.isArray(list) ? list : []).flatMap((entry) => {
        const person = obj(entry);
        // The first is their Matrix id. Numbers that weren't looked up have only the other.
        const id = str(person.mxid) ?? str(person.id);
        if (!id) return [];
        const addresses = Array.isArray(person.identifiers) ? person.identifiers : [];
        const detail = addresses.map((a) => READABLE.exec(String(a))?.[1]).find((a) => a);
        // An empty name says as little as none.
        const name = [str(person.name)?.trim(), detail, str(person.id)].find((x) => x) ?? "Unknown";
        const picture = str(person.avatar_url);
        const chatId = str(person.dm_room_mxid);
        return [
            {
                id,
                name,
                ...(detail && detail !== name ? { detail } : {}),
                ...(picture?.startsWith("mxc://") ? { picture } : {}),
                ...(chatId ? { chatId } : {}),
            },
        ];
    });
}

/** The person's contacts on this account. */
export const contactsOf = async ({ client, prefix, login }: Desk): Promise<Reachable[]> =>
    peopleFrom((await read(client, prefix, "/contacts", login)).contacts);

/** Whoever has exactly this phone number, username or email address. */
export const resolve = async ({ client, prefix, login }: Desk, exact: string): Promise<Reachable[]> =>
    peopleFrom([await read(client, prefix, `/resolve_identifier/${encodeURIComponent(exact)}`, login, ASKING)]);

/** People with a name like this. */
export const search = async (desk: Desk, like: string): Promise<Reachable[]> =>
    peopleFrom((await ask(desk, "/search_users", { query: like })).results);

/**
 * Tells a bridge that the person is looking at a chat. Some then ask the network about it again, and bring its settings
 * and rights up to date. The chat itself says which account it belongs to.
 */
export const viewChat = async (desk: Omit<Desk, "login">, chatId: string): Promise<unknown> =>
    ask(desk, `/viewing_chat/${encodeURIComponent(chatId)}`);

/** Opens the direct chat with someone, or makes it. Gives the id of its room. */
export const createDirect = async (desk: Desk, personId: string): Promise<string | undefined> =>
    str((await ask(desk, `/create_dm/${encodeURIComponent(personId)}`)).dm_room_mxid);

/** A group that was made. `missing` are the ids of those the network left out. */
interface CreatedGroup {
    chatId: string | undefined;
    missing: string[];
}

/** Makes a group. */
export async function createGroup(desk: Desk, name: string, people: string[]): Promise<CreatedGroup> {
    const answer = await ask(desk, "/create_group/group", {
        participants: people,
        ...(name ? { name: { name } } : {}),
    });
    return {
        chatId: str(answer.mxid),
        missing: Object.entries(obj(answer.failed_participants)).map(([id, who]) => str(obj(who).user_mxid) ?? id),
    };
}
