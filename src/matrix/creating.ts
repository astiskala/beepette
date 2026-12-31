/** @file Starts chats and groups on one of the person's accounts, through the bridge that holds it. */

import { MatrixError, type MatrixClient } from "matrix-js-sdk";
import { byName, groupProblem, hasName, lookupFor, type Reachable } from "../domain/newChats.ts";
import type { Account, Chat } from "../domain/types.ts";
import { Unseen, type MadeGroup, type Snapshot, type Source, type Starter } from "../source/source.ts";
import * as bridge from "./bridgeCalls.ts";
import { bridgeAddress, type GuardState } from "./guard.ts";
import { untilSeen } from "./patience.ts";
import { bridgesOf, placeOf } from "./rooms.ts";
import { Blocked, refusal } from "./writer.ts";

/** How long to wait for a new chat to come with a sync, in milliseconds. */
const PATIENCE = 45_000;

/** What starting chats needs from the source. */
interface Session {
    client: MatrixClient;
    guard: GuardState;
    source: Pick<Source, "snapshot" | "subscribe">;
}

/** One account, with the bridge behind it. */
interface Home {
    networkId: string;
    prefix: string;
    /** Left out if no chat names it, as in an account that is only in groups. */
    login?: string;
}

/** The chats that go through one account. */
const chatsOn = (snap: Snapshot, accountId: string): Chat[] =>
    snap.chats.filter((c) => c.route.state === "clear" && c.route.accountId === accountId);

/** Works out the bridge and the login behind an account, or nothing if its chats don't agree on them. */
function homeOf({ client, source }: Session, account: Account): Home | undefined {
    const snap = source.snapshot();
    const names = new Set<string>();
    const logins = new Set<string>();
    for (const chat of chatsOn(snap, account.id)) {
        const room = client.getRoom(chat.id);
        if (!room) continue;
        const place = placeOf(room);
        if (place?.accountId !== account.networkId) continue;
        const name = bridgesOf(room)[0]?.places.at(-1);
        if (name !== undefined) names.add(name);
        if (place.login) logins.add(place.login);
    }
    const [name] = names;
    const [login] = logins;
    const prefix = name === undefined ? undefined : bridgeAddress(name);
    const alone = snap.accounts.filter((a) => a.networkId === account.networkId).length === 1;
    // Groups that several accounts share name no login, so a chat started from there could go to the wrong one.
    if (!prefix || names.size > 1 || logins.size > 1 || (!login && !alone)) return undefined;
    return { networkId: account.networkId, prefix, ...(login ? { login } : {}) };
}

/** The login of an account. One that no chat names is only certain if the bridge knows no other. */
async function loginOf(client: MatrixClient, { login, prefix }: Home): Promise<string | undefined> {
    if (login !== undefined) return login;
    const all = await bridge.loginsOf(client, prefix);
    return all.length === 1 ? all[0] : undefined;
}

/** What to say when a bridge can't do what it was asked. Never includes its own words, which can hold ids. */
function wordsFor(e: unknown): Error {
    if (e instanceof Unseen || e instanceof Blocked) return e;
    if (e instanceof MatrixError) {
        if (e.errcode === "M_LIMIT_EXCEEDED") {
            return new Error("The network wants you to wait a little. Try again later.");
        }
        if (e.errcode === "FI.MAU.GMESSAGES.RCS_REQUIRES_NAME") return new Error("Give the group a name.");
        if (e.errcode === "M_NOT_FOUND") return new Error("The network couldn't find them.");
        if (isRefusal(e)) return new Error("The network didn't allow it.");
    }
    return new Error(refusal(e));
}

/** Whether the bridge turned a request down before it did anything. After any other error it may have been done. */
const isRefusal = (e: unknown): boolean =>
    e instanceof MatrixError &&
    e.httpStatus !== undefined &&
    e.httpStatus >= 400 &&
    e.httpStatus < 499 &&
    e.httpStatus !== 408;

/** Whether nobody has the address that was asked for. Bridges turn down one that no account there could have. */
const isNobody = (e: unknown): boolean =>
    e instanceof MatrixError && (e.errcode === "M_NOT_FOUND" || e.errcode === "M_INVALID_PARAM");

/** The accounts where new chats can be started. One whose bridge doesn't answer as expected is left out. */
export async function startersFor(
    client: MatrixClient | undefined,
    guard: GuardState,
    source: Session["source"],
): Promise<Starter[]> {
    if (!client) return [];
    const session = { client, guard, source };
    const asked = new Map<string, ReturnType<typeof bridge.allowsOf>>();
    const all = source.snapshot().accounts.map(async (account): Promise<Starter[]> => {
        const home = homeOf(session, account);
        if (!home) return [];
        const allows = asked.get(home.prefix) ?? bridge.allowsOf(client, home.prefix);
        asked.set(home.prefix, allows);
        const { ways, group, contacts } = await allows;
        if (!ways && !group) return [];
        const login = await loginOf(client, home);
        return login === undefined
            ? []
            : [new BridgeStarter(session, account, { ...home, login }, { ways, group }, contacts)];
    });
    return (await Promise.allSettled(all)).flatMap((r) => (r.status === "fulfilled" ? r.value : []));
}

/** Starts chats on one account. It stays with the login it was made for. */
class BridgeStarter implements Starter {
    readonly accountId: string;
    readonly ways?: NonNullable<Starter["ways"]>;
    readonly group?: NonNullable<Starter["group"]>;
    private readonly desk: bridge.Desk;

    constructor(
        private readonly session: Session,
        account: Account,
        private readonly home: Required<Home>,
        { ways, group }: { ways: Starter["ways"]; group: Starter["group"] },
        private readonly hasContacts: boolean,
    ) {
        this.accountId = account.id;
        if (ways) this.ways = ways;
        if (group) this.group = group;
        const { client, guard } = session;
        const { prefix, login } = home;
        const stop = () => {
            const now = homeOf(session, account);
            const same = now?.prefix === prefix && (now.login ?? login) === login;
            return same && session.source.snapshot().changes === "on"
                ? undefined
                : "This account changed. Open New chat again.";
        };
        this.desk = { client, guard, prefix, login, stop };
    }

    /** The account's contacts and the people in its chats, by name. */
    async people(): Promise<{ people: Reachable[]; complete: boolean }> {
        const contacts = this.hasContacts ? await bridge.contactsOf(this.desk).catch(() => undefined) : [];
        const people = new Map<string, Reachable>();
        for (const p of contacts ?? []) people.set(p.id, p);
        for (const p of this.known()) people.set(p.id, { ...p, ...people.get(p.id) });
        return {
            people: [...people.values()].map(this.withChat).toSorted(byName),
            complete: contacts !== undefined,
        };
    }

    /** The people in the chats of this account. */
    private known(): Reachable[] {
        return chatsOn(this.session.source.snapshot(), this.accountId)
            .filter((c) => !c.aside)
            .flatMap((c) =>
                c.participants
                    .filter((p) => p.role === "person" && hasName(p))
                    .map(({ id, name, picture }) => ({
                        id,
                        name,
                        ...(picture ? { picture } : {}),
                        ...(c.group ? { detail: `In ${c.name}` } : {}),
                    })),
            );
    }

    /** Adds the direct chat there is with someone. The bridge can name one that isn't shown here, which is left out. */
    private readonly withChat = ({ chatId, ...person }: Reachable): Reachable => {
        const direct = chatsOn(this.session.source.snapshot(), this.accountId).filter((c) => !c.group);
        const chat =
            direct.find((c) => c.id === chatId) ?? direct.find((c) => c.participants.some((p) => p.id === person.id));
        return chat ? { ...person, chatId: chat.id } : person;
    };

    /** Asks the network for whoever these words name. */
    async find(typed: string): Promise<Reachable[]> {
        const { exact, like } = lookupFor(typed, this.ways ?? {});
        const nobody = (e: unknown) => {
            if (isNobody(e)) return [];
            throw wordsFor(e);
        };
        const answers = await Promise.allSettled([
            ...(exact === undefined ? [] : [bridge.resolve(this.desk, exact).catch(nobody)]),
            ...(like === undefined ? [] : [bridge.search(this.desk, like).catch(nobody)]),
        ]);
        const found = answers.flatMap((a) => (a.status === "fulfilled" ? a.value : []));
        const failed = answers.find((a) => a.status === "rejected");
        if (!found.length && failed) throw failed.reason;
        return [...new Map(found.map((p) => [p.id, this.withChat(p)])).values()];
    }

    /** Opens the direct chat with someone, and makes it if there is none yet. */
    async start(person: Reachable): Promise<string> {
        const { chatId } = this.withChat(person);
        if (chatId) return chatId;
        try {
            const id = await bridge.createDirect(this.desk, person.id);
            if (!id) throw new Blocked("The network didn't start this chat.");
            await this.untilHere(id);
            return id;
        } catch (e) {
            throw wordsFor(e);
        }
    }

    /** Makes a group. It is asked for once, and never again by itself. */
    async create(title: string, people: Reachable[]): Promise<MadeGroup> {
        const name = this.group?.name ? title.trim() : "";
        const reason = this.group ? groupProblem(this.group, name, people.length) : "New groups aren't possible here.";
        if (reason) return { kind: "refused", reason };
        try {
            const { chatId, missing } = await bridge.createGroup(
                this.desk,
                name,
                people.map((p) => p.id),
            );
            if (!chatId) return { kind: "unknown" };
            const shown = await this.untilHere(chatId).then(
                () => true,
                () => false,
            );
            const nameOf = (id: string) => people.find((p) => p.id === id)?.name ?? "Someone";
            return { kind: "made", chatId, shown, missing: missing.map(nameOf) };
        } catch (e) {
            return e instanceof Blocked || isRefusal(e)
                ? { kind: "refused", reason: wordsFor(e).message }
                : { kind: "unknown" };
        }
    }

    /** Waits for a new chat to show up, on the network and the account it was asked on. */
    private untilHere(id: string): Promise<void> {
        const { client, source } = this.session;
        return untilSeen(
            (l) => source.subscribe(l),
            () => {
                const room = client.getRoom(id);
                const place = room && placeOf(room);
                const here =
                    place?.accountId === this.home.networkId && (!place.login || place.login === this.home.login);
                return here && source.snapshot().chats.some((c) => c.id === id && c.route.state === "clear");
            },
            PATIENCE,
        );
    }
}
