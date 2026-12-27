/** @file The one place that steps around the library's types, which only know events in the Matrix specification. */

import type { MatrixClient, MatrixEvent } from "matrix-js-sdk";
import type { ACCEPT, DELETE_CHAT, Json, TIMER } from "../beeper/formats.ts";
import type { POLL, VOTE } from "../beeper/polls.ts";
import type { STICKER } from "./media.ts";

/** What the server answers when it takes an event. */
interface Sent {
    event_id: string;
}

/**
 * The library's client, for the events whose content Beepette builds itself, from the formats in `src/beeper`. It takes
 * only the types that Beepette uses, so a misspelt one doesn't compile.
 */
interface RawClient {
    /** What the account holds under this type, from the last sync. */
    getAccountData(
        type: "com.beeper.favourites_order" | "com.beeper.feature_flags" | "com.beeper.chat_list_rules",
    ): MatrixEvent | undefined;
    /** Saves something for the whole account. */
    setAccountData(type: "com.beeper.favourites_order", content: Json): Promise<unknown>;
    /** Saves something of the account's own about one chat. */
    setRoomAccountData(
        chatId: string,
        type: "com.beeper.mute" | "com.beeper.inbox.done",
        content: Json,
    ): Promise<unknown>;
    /** Sends a message or another event, encrypted if the chat is. `id` lets a repeat count once. */
    sendEvent(
        chatId: string,
        type: "m.room.message" | typeof STICKER | typeof POLL | typeof VOTE | typeof ACCEPT | typeof DELETE_CHAT,
        content: Json,
        id: string,
    ): Promise<Sent>;
    /** Changes something that belongs to the chat itself. */
    sendStateEvent(
        chatId: string,
        type: typeof TIMER | "m.room.name" | "m.room.topic" | "m.room.member" | "m.space.child",
        content: Json,
        key: string,
    ): Promise<Sent>;
}

/** The kinds of state that a change to a chat can write. */
export type SettingType = Exclude<Parameters<RawClient["sendStateEvent"]>[1], "m.space.child">;

/**
 * Gives the client in a form that takes these events. The library's own types refuse any type outside the
 * specification, so this is the one place that steps around them.
 */
export const raw = (client: MatrixClient): RawClient => client as unknown as RawClient;
