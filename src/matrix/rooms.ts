/**
 * @file Reads what the library holds about rooms: which are chats, on which network and account they are, who is in
 * them, and what may be done there. Nothing here keeps state.
 */

import { capabilitiesFrom, NATIVE } from "../beeper/features.ts";
import * as sdk from "matrix-js-sdk";
import type { MatrixClient, MatrixEvent, Room, RoomMember } from "matrix-js-sdk";
import {
    bridgeRecords,
    hiddenByRule,
    DELETE_CHAT,
    isFamiliarMerge,
    isRemovalRecordRoom,
    mergedMembers,
    mergeLimit,
    nativeRecord,
    networkFrom,
    moment,
    num,
    obj,
    roomKind,
    snoozedIn,
    type BridgeRecord,
    type Json,
    roleOf,
    TIMER,
    routeOf,
} from "../beeper/formats.ts";
import type {
    Account,
    Aside,
    Capabilities,
    Chat,
    GroupRules,
    MergedChat,
    Network,
    Participant,
} from "../domain/types.ts";
import { raw } from "./rawClient.ts";

/** The state events of one type in a room, as they are now. */
export const stateOf = (room: Room, type: string): MatrixEvent[] =>
    room.getLiveTimeline().getState(sdk.EventTimeline.FORWARDS)?.getStateEvents(type) ?? [];
/** The content of the event that made a room. */
const createOf = (room: Room): Json => obj(stateOf(room, "m.room.create")[0]?.getContent());

/** Whether a room is a chat to show, and not one that Beeper keeps settings or lists in. */
export function isConversationRoom(room: Room, me: string): boolean {
    if (room.getMyMembership() !== "join") return false;
    const state = room.getLiveTimeline().getState(sdk.EventTimeline.FORWARDS);
    const create = state?.getStateEvents("m.room.create", "");
    if (roomKind(obj(create?.getContent())) !== "chat") return false;
    const creator = create?.getSender();
    const name = state?.getStateEvents("m.room.name", "");
    const topic = state?.getStateEvents("m.room.topic", "");
    const creatorAuthored =
        !!creator && creator !== me && creator === name?.getSender() && creator === topic?.getSender();
    return !isRemovalRecordRoom(
        name?.getContent().name,
        topic?.getContent().topic,
        creatorAuthored,
        stateOf(room, "m.bridge").length > 0,
    );
}

/**
 * The name of a room. The library adds an address to a name that two people share, which means nothing to a person.
 * Other people choose these names.
 */
export const nameOf = (room: Room): string =>
    stateOf(room, "m.room.name")[0]?.getContent().name
        ? room.name
        : room.name.replaceAll(/ \(@[^\s():]+:[^\s()]+\)/g, "");

/** What Beeper says is switched on for this account. */
const flagsOf = (client: MatrixClient): Json | undefined =>
    raw(client).getAccountData("com.beeper.feature_flags")?.getContent();
/** How many merged chats the person's plan includes. The lowest number if that can't be read. */
export const mergeLimitOf = (client: MatrixClient): number => mergeLimit(flagsOf(client));
/** The same number to show. Nothing if the plan has no limit. */
export const knownLimit = (client: MatrixClient): number | undefined => {
    const limit = mergeLimitOf(client);
    return Number.isFinite(limit) ? limit : undefined;
};

/**
 * The merged chats to show. Beeper keeps the oldest when there are more than the plan allows, and shows the others'
 * chats apart.
 */
export const mergedChats = (client: MatrixClient): MergedChat[] => allMerged(client).slice(0, mergeLimitOf(client));

/** Every merged chat that the person made and is still in. */
export function allMerged(client: MatrixClient): MergedChat[] {
    return client
        .getRooms()
        .filter((r) => r.getMyMembership() === "join" && isMerged(r) && isOurs(r))
        .toSorted((a, b) => createdAt(a) - createdAt(b) || a.roomId.localeCompare(b.roomId))
        .map((r) => ({ room: r, picture: pictureIn(stateOf(r, "m.room.avatar")[0]?.getContent().url) }))
        .map(({ room: r, picture }) => ({
            id: r.roomId,
            ...(picture ? { picture } : {}),
            // Without its own name, the merged chat is called after its first member.
            name: stateOf(r, "m.room.name")[0]?.getContent().name ? r.name : "",
            chatIds: membersOf(r),
            ...snoozeOf(r),
            ...(isFamiliar(r) ? {} : { fixed: true as const }),
        }));
}

/** Whether a merged chat looks the way Beeper makes them, so that changing it is safe. */
const isFamiliar = (room: Room): boolean =>
    isFamiliarMerge(
        ["m.room.create", "m.room.member", "m.room.tombstone", "m.space.child"].flatMap((type) =>
            stateOf(room, type).map((e) => ({
                type,
                key: e.getStateKey() ?? "",
                sender: e.getSender() ?? "",
                content: e.getContent(),
            })),
        ),
        room.myUserId,
    );

/** Whether a room is a merged chat, which holds other chats and no messages. */
export const isMerged = (room: Room): boolean => roomKind(createOf(room)) === "merged";

/** Whether a room was made by the person, or by someone trusted to act for them. */
const isOurs = (room: Room): boolean => stateOf(room, "m.room.create").some((e) => isTrusted(e, room.myUserId));

/** The chats in a merged one. Only trusted records count. */
export const membersOf = (room: Room): string[] =>
    isMerged(room)
        ? mergedMembers(
              stateOf(room, "m.space.child")
                  .filter((e) => isTrusted(e, room.myUserId))
                  .map((e) => ({ id: e.getStateKey() ?? "", content: e.getContent() })),
          )
        : [];

/**
 * Whether an event was sent by the person or by Beeper's own server, the only one that hosts bridges. Without this,
 * whoever made a room could pass for one, or group chats.
 */
const isTrusted = (e: MatrixEvent, me: string): boolean => e.getSender() === me || isBridged(e.getSender());

/** Whether an account lives on the server where Beeper keeps its bridges, their bots and the people they speak for. */
const isBridged = (userId: string | undefined): boolean => userId?.endsWith(":beeper.local") === true;

/**
 * Whether a room is a chat between Matrix accounts, such as two people on Beeper, with no network behind it. A bridged
 * chat that lost its record must never pass for one, so any trace of a bridge rules it out. Members load late, but
 * whoever made the room and the summary are there from the first sync.
 */
export function isNative(room: Room): boolean {
    const maker = stateOf(room, "m.room.create")[0]?.getSender();
    if (!maker || isBridged(maker)) return false;
    const records = ["m.bridge", "com.beeper.room_features"].flatMap((type) => stateOf(room, type));
    if (records.some((e) => isTrusted(e, room.myUserId))) return false;
    const powers = stateOf(room, "m.room.power_levels").flatMap((e) => Object.keys(obj(e.getContent().users)));
    const members = stateOf(room, "m.room.member").map((e) => e.getStateKey());
    return ![...powers, ...members, room.guessDMUserId()].some(isBridged);
}

/** The networks and accounts that a room is linked to, as its trusted bridges say. Beeper itself, if it has none. */
export const bridgesOf = (room: Room): BridgeRecord[] =>
    isNative(room)
        ? [nativeRecord(room.getInvitedAndJoinedMemberCount() > 2)]
        : bridgeRecords(
              stateOf(room, "m.bridge")
                  .filter((e) => isTrusted(e, room.myUserId))
                  .map((e) => ({ at: e.getTs(), content: e.getContent() })),
          );

/** The network a chat is on, and which of the person's accounts there it belongs to, if the bridge says. */
export interface Place {
    accountId: string;
    login: string | null;
}

/**
 * Where a message to this chat would go. Undefined when that isn't certain. Read afresh each time, since a message that
 * goes to the wrong place can't be called back.
 */
export function placeOf(room: Room): Place | undefined {
    const records = bridgesOf(room);
    const route = routeOf(records);
    return route.state === "clear" ? { accountId: route.accountId, login: records[0]?.login ?? null } : undefined;
}

/** Whether two routes go through the same account and login. */
export const samePlace = (a: Partial<Place> | undefined, b: Partial<Place> | undefined): boolean =>
    !!a && !!b && a.accountId === b.accountId && a.login === b.login;

/** An address on the homeserver. A picture from anywhere else is left out. */
const pictureIn = (address: unknown): string | undefined =>
    typeof address === "string" && address.startsWith("mxc://") ? address : undefined;

/** The picture of a chat. Bridges give most direct chats none of their own, only the person in them. */
export function pictureOf(room: Room, name: string, group: boolean, participants: Participant[]): string | undefined {
    const own = pictureIn(stateOf(room, "m.room.avatar")[0]?.getContent().url);
    const bridge = stateOf(room, "m.bridge")
        .filter((e) => isTrusted(e, room.myUserId))
        .map((e) => pictureIn(obj(e.getContent().channel).avatar_url))
        .find((x) => x);
    if (own || bridge || group) return own ?? bridge;
    const people = participants.filter((p) => p.role === "person");
    return (people.length === 1 ? people[0] : people.find((p) => p.name === name))?.picture;
}

/** The address of a member's profile picture. */
export const pictureOfMember = (member: RoomMember | null): string | undefined => pictureIn(member?.getMxcAvatarUrl());

/** The members of a chat, each with their role. */
export const participantsOf = (room: Room, me: string, bots: string[]): Participant[] =>
    room.getJoinedMembers().map((m) => {
        const picture = pictureOfMember(m);
        return {
            id: m.userId,
            name: m.userId === me ? "You" : m.rawDisplayName,
            role: roleOf(m.userId, me, obj(m.events.member?.getContent()), bots),
            ...(picture ? { picture } : {}),
        };
    });

/** Why the inbox leaves a chat out, if it does. */
export function asideOf(client: MatrixClient, record: BridgeRecord | undefined, group: boolean): Aside | undefined {
    if (!record) return undefined;
    if (record.request) return "request";
    const rules = obj(raw(client).getAccountData("com.beeper.chat_list_rules")?.getContent());
    return hiddenByRule(rules, record.places, group) ? "hidden" : undefined;
}

/** When a room was made. */
export const createdAt = (room: Room): number => moment(stateOf(room, "m.room.create")[0]?.getTs() ?? 0);

/** When the person started a chat themself, or zero if someone else or a bridge made the room. */
export const startedAt = (room: Room, me: string): number =>
    stateOf(room, "m.room.create")[0]?.getSender() === me ? createdAt(room) : 0;

/** Whether a notification rule keeps a chat quiet. */
const isQuiet = (r: sdk.IPushRule) => r.enabled && !r.actions.includes(sdk.PushRuleActionName.Notify);

/** The chat a general rule is about, if it is about just one. */
function chatOf(r: sdk.IPushRule): string | undefined {
    const [only, ...more] = r.conditions ?? [];
    if (!only || more.length || !("key" in only) || only.key !== "room_id" || !("pattern" in only)) return undefined;
    return typeof only.pattern === "string" ? only.pattern : undefined;
}

/** Whether another app muted a chat with a general rule. It outranks the chat's own, and Beepette leaves it alone. */
export const mutedByOverride = (client: MatrixClient, chatId: string): boolean =>
    (client.pushRules?.global.override ?? []).some((r) => isQuiet(r) && chatOf(r) === chatId);

/** The chats that a push rule keeps quiet: one for that chat whose actions don't notify. */
export function mutedRooms(client: MatrixClient): Set<string> {
    const { room = [], override = [] } = client.pushRules?.global ?? {};
    return new Set([
        ...room.filter(isQuiet).map((r) => r.rule_id),
        ...override.filter(isQuiet).flatMap((r) => chatOf(r) ?? []),
    ]);
}

/**
 * What to call one of several accounts on a network. A phone number says which it is. Other ids mean nothing to a
 * person.
 */
const accountLabel = (login: string, i: number): string =>
    /^\+?\d{7,15}$/.test(login) ? `+${login.replace("+", "")}` : `account ${i + 1}`;

/** The id that `directory` gives the account behind a place. */
export const accountIn = ({ accountId, login }: Partial<Place>, accounts: Account[]): string =>
    accounts.find((a) => a.id === `${accountId}/${login}`)?.id ?? accountId ?? "";

/** Splits a network into accounts, but only when the person has several there. */
function accountsOn(network: Network, logins: Set<string>, shared: boolean): Account[] {
    if (logins.size < 2) return [{ id: network.id, networkId: network.id, label: network.name }];
    return [
        ...[...logins].toSorted().map((login, i) => ({
            id: `${network.id}/${login}`,
            networkId: network.id,
            label: accountLabel(login, i),
        })),
        ...(shared ? [{ id: network.id, networkId: network.id, label: "shared" }] : []),
    ];
}

/**
 * Works out the networks and accounts behind these chats, and names the account in each chat's route. Networks come by
 * number of chats, so the rail starts with the busiest.
 */
export function directory(all: { chat: Chat; bridges: BridgeRecord[] }[]): {
    chats: Chat[];
    networks: Network[];
    accounts: Account[];
} {
    const seen = new Map<string, { network: Network; count: number; logins: Set<string>; shared: boolean }>();
    for (const { chat, bridges } of all) {
        if (chat.route.state !== "clear" || !bridges[0]) continue;
        const { networkId, name, login } = bridges[0];
        const entry = seen.get(networkId) ?? {
            network: networkFrom(networkId, name),
            count: 0,
            logins: new Set<string>(),
            shared: false,
        };
        entry.count++;
        if (login) entry.logins.add(login);
        else entry.shared = true;
        seen.set(networkId, entry);
    }
    const busiest = [...seen.values()].toSorted((a, b) => b.count - a.count);
    const accountOf = (chat: Chat, [first]: BridgeRecord[]): Chat =>
        first?.login && chat.route.state === "clear" && (seen.get(first.networkId)?.logins.size ?? 0) > 1
            ? { ...chat, route: { state: "clear", accountId: `${first.networkId}/${first.login}` } }
            : chat;
    return {
        chats: all.map((x) => accountOf(x.chat, x.bridges)),
        networks: busiest.map((e) => e.network),
        accounts: busiest.flatMap((e) => accountsOn(e.network, e.logins, e.shared)),
    };
}

const TIMERS = ["after_send", "after_read", "after_read_by_recipient"];

/** The chat's own timer, in the two fields known here. Whoever may change the chat can write anything beside them. */
export function timerIn(room: Room): { type: string; timer: number } | undefined {
    const state = room.getLiveTimeline().getState(sdk.EventTimeline.FORWARDS);
    const content = obj(state?.getStateEvents(TIMER, "")?.getContent());
    const [type, timer] = [content.type, num(content.timer)];
    const known = typeof type === "string" && TIMERS.includes(type) && timer !== undefined && timer > 0;
    return known ? { type, timer } : undefined;
}

/** What the chat is for, and when its messages go away by themselves. */
export function aboutOf(room: Room): Pick<Chat, "about" | "timer"> {
    const topic: unknown = stateOf(room, "m.room.topic")[0]?.getContent().topic;
    const about = typeof topic === "string" ? topic.trim() : "";
    const { type, timer } = timerIn(room) ?? {};
    const seconds = Math.round((timer ?? 0) / 1000);
    const from = type === "after_send" ? "sending" : "reading";
    return { ...(about ? { about } : {}), ...(seconds > 0 ? { timer: { seconds, from } } : {}) };
}

/** What the account keeps about a room under one type. */
export const roomData = (room: Room, type: string): Json => obj(room.getAccountData(type)?.getContent());

/** Until when a chat is snoozed, while it still is. */
export function snoozeOf(room: Room): { snoozedUntil?: number } {
    const until = snoozedIn(roomData(room, "com.beeper.chats.snoozed"));
    return until !== undefined && until > Date.now() ? { snoozedUntil: until } : {};
}

/**
 * Whether a chat was marked as unread by hand, and when. Reads `m.marked_unread`, or the name it had before it was
 * standard.
 */
export function markedUnread(room: Room): { unread: boolean; at: number | undefined } {
    const type = room.getAccountData("m.marked_unread") ? "m.marked_unread" : "com.famedly.marked_unread";
    const content = roomData(room, type);
    return { unread: content.unread === true, at: num(content.ts) };
}

/** The place that Beeper's server gave an event. Clocks can be wrong, this isn't. */
export const orderOf = (e: MatrixEvent): number | undefined => num(obj(e.getUnsigned())["com.beeper.hs.order"]);

/** Which changes to a group the person has the right to make, out of those the network has. */
function rightsIn(room: Room, group: GroupRules): GroupRules {
    const now = room.getLiveTimeline().getState(sdk.EventTimeline.FORWARDS);
    const mine = room.getMember(room.myUserId)?.powerLevel ?? 0;
    const may = {
        name: now?.maySendStateEvent("m.room.name", room.myUserId),
        about: now?.maySendStateEvent("m.room.topic", room.myUserId),
        add: now?.hasSufficientPowerLevelFor("invite", mine),
        remove: now?.hasSufficientPowerLevelFor("kick", mine),
    };
    return Object.fromEntries(Object.entries(group).filter(([rule]) => may[rule as keyof GroupRules]));
}

/** Whether the person has the right to send the request to delete this chat, going by what the bridge last set. */
export const mayDelete = (room: Room): boolean =>
    room.getLiveTimeline().getState(sdk.EventTimeline.FORWARDS)?.maySendEvent(DELETE_CHAT, room.myUserId) ?? false;

/**
 * What the network and the person's rights allow in a chat. The bridge describes it, under the same key as its
 * `m.bridge` record. Nobody else's word counts. A chat without a network has no bridge to ask.
 */
export function capabilitiesOf(room: Room): Capabilities {
    if (isNative(room)) return NATIVE;
    const newest = (events: MatrixEvent[]) =>
        events
            .filter((e) => isTrusted(e, room.myUserId))
            .reduce<MatrixEvent | undefined>((a, b) => (a && a.getTs() > b.getTs() ? a : b), undefined);
    const bridge = newest(
        stateOf(room, "m.bridge").filter((e) => bridgeRecords([{ at: 0, content: e.getContent() }])[0]),
    );
    const features = stateOf(room, "com.beeper.room_features").filter((e) => e.getStateKey() === bridge?.getStateKey());
    const { timers, group, ...can } = capabilitiesFrom(obj(newest(features)?.getContent()));
    const may = room.getLiveTimeline().getState(sdk.EventTimeline.FORWARDS)?.maySendStateEvent(TIMER, room.myUserId);
    const rules = group && bridgesOf(room)[0]?.group ? rightsIn(room, group) : {};
    return { ...can, ...(timers && may ? { timers } : {}), ...(Object.keys(rules).length ? { group: rules } : {}) };
}
