import * as sdk from "matrix-js-sdk";
import type { MatrixClient, Room } from "matrix-js-sdk";
import { isMerged } from "./rooms.ts";

/** Settings of the account that change how chats are listed. */
const LIST_RULES = [
    "m.push_rules",
    "com.beeper.favourites_order",
    "com.beeper.chat_list_rules",
    "com.beeper.feature_flags",
];

/** Tells which chats to read again as the library hears of changes. */
export function watch(
    client: MatrixClient,
    on: { chat: (id: string) => void; all: () => void; reset: (id: string) => void },
): void {
    const touch = (room: Room | undefined) => room && on.chat(room.roomId);
    const touchId = (id: string | undefined) => id && on.chat(id);
    client.on(sdk.RoomEvent.Timeline, (_e, room) => touch(room));
    client.on(sdk.RoomEvent.TimelineReset, (room) => {
        touch(room);
        if (room) on.reset(room.roomId);
    });
    client.on(sdk.RoomEvent.LocalEchoUpdated, (_e, room) => touch(room));
    client.on(sdk.RoomEvent.Redaction, (_e, room) => touch(room));
    client.on(sdk.RoomEvent.Receipt, (_e, room) => touch(room));
    client.on(sdk.RoomEvent.Tags, (_e, room) => (isMerged(room) ? on.all() : touch(room)));
    client.on(sdk.RoomEvent.AccountData, (_e, room) => touch(room));
    client.on(sdk.RoomEvent.Name, touch);
    client.on(sdk.RoomEvent.MyMembership, touch);
    client.on(sdk.RoomMemberEvent.Typing, (_e, member) => touchId(member.roomId));
    client.on(sdk.RoomStateEvent.Events, (e, state) =>
        // Its members take their place in the list from the merged chat.
        e.getType() === "m.space.child" ? on.all() : touchId(state.roomId),
    );
    client.on(sdk.MatrixEventEvent.Decrypted, (e) => touchId(e.getRoomId()));
    client.on(sdk.MatrixEventEvent.Replaced, (e) => touchId(e.getRoomId()));
    client.on(sdk.ClientEvent.AccountData, (e) => {
        if (LIST_RULES.includes(e.getType())) on.all();
    });
}
