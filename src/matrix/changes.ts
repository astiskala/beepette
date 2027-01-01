import type { MatrixEvent, Room } from "matrix-js-sdk";
import { moment, obj, roleOf, str, type Json } from "../beeper/formats.ts";
import { inShort } from "../domain/text.ts";
import type { Message } from "../domain/types.ts";
import { toMessage } from "./messages.ts";
import { bridgesOf } from "./rooms.ts";

/** A change to a group that is told between its messages, such as someone joining. */
interface Change {
    who: string;
    what: string;
}

/** Bridges mark what only brings a chat up to date, rather than having just happened. */
const isQuiet = (content: Json): boolean => content["com.beeper.exclude_from_timeline"] === true;

/** Says in a word how someone's membership changed. Undefined when there is nothing worth showing. */
function moved(from: string | undefined, to: string | undefined, byThemself: boolean): string | undefined {
    if (to === "join" && from !== "join") return "joined";
    if (from !== "join" || (to !== "leave" && to !== "ban")) return undefined;
    return to === "leave" && byThemself ? "left" : "removed";
}

/** Describes someone joining, leaving or being removed. The network's bots are left out. */
function memberChange(room: Room, e: MatrixEvent, me: string, bots: string[]): Change | undefined {
    const id = e.getStateKey() ?? "";
    const [now, before] = [obj(e.getContent()), obj(e.getPrevContent())];
    const role = roleOf(id, me, { ...before, ...now }, bots);
    const what = moved(str(before.membership), str(now.membership), e.getSender() === id);
    if (!what || (role !== "person" && role !== "self")) return undefined;
    const who =
        id === me
            ? "You"
            : (str(now.displayname) ?? str(before.displayname) ?? room.getMember(id)?.rawDisplayName ?? id);
    return { who, what };
}

/** Describes a new name for the group. */
function nameChange(room: Room, e: MatrixEvent, me: string, bots: string[]): Change | undefined {
    const [now, before] = [obj(e.getContent()), str(obj(e.getPrevContent()).name)];
    const name = str(now.name);
    // Without a name before, this is how the group was set up. An implicit one is only a list of who is in it.
    if (!name || !before || name === before || now["fi.mau.implicit_name"] === true) return undefined;
    const by = e.getSender() ?? "";
    const other = bots.includes(by) ? undefined : room.getMember(by)?.rawDisplayName;
    const who = by === me ? "You" : other;
    return who ? { who, what: `changed the name to “${name}”` } : { who: "The name", what: `was changed to “${name}”` };
}

/** A map, because the sender picks the type, and an object would answer to names such as "constructor". */
const READERS = new Map([
    ["m.room.member", memberChange],
    ["m.room.name", nameChange],
]);

/** Changes of one kind share a line if they are less than an hour apart, in milliseconds. */
const HOUR = 3_600_000;

/** "Dana joined", "Dana and Farid were removed". */
function words(names: string[], what: string): string {
    if (what !== "removed") return `${inShort(names)} ${what}`;
    return `${inShort(names)} ${names.length > 1 || names[0] === "You" ? "were" : "was"} removed`;
}

/** The messages of a chat, with what changed in a group told between them. Several in a row share a line. */
export function withChanges(
    room: Room,
    events: MatrixEvent[],
    me: string,
    group: boolean,
    isShown: (e: MatrixEvent) => boolean,
): Message[] {
    const bots = bridgesOf(room).flatMap((b) => b.bot ?? []);
    const list: Message[] = [];
    // Everyone joins before the first message of a new group, which is no news.
    let begun = !events.some((e) => e.getType() === "m.room.create");
    let run: { what: string; names: string[]; at: number } | undefined;
    for (const e of events) {
        if (isShown(e)) {
            list.push(toMessage(room, e, me));
            [begun, run] = [true, undefined];
            continue;
        }
        const read = READERS.get(e.getType());
        if (!group || !begun || !read || !e.isState() || isQuiet(e.getContent())) continue;
        const change = read(room, e, me, bots);
        if (!change) continue;
        const at = moment(e.getTs());
        const goesOn = run?.what === change.what && Math.abs(at - run.at) < HOUR;
        if (goesOn) list.pop();
        const names: string[] = [...new Set([...(goesOn && run ? run.names : []), change.who])];
        run = { what: change.what, names, at };
        list.push({
            id: e.getId() ?? "",
            chatId: room.roomId,
            senderId: e.getSender() ?? "",
            senderName: change.who,
            mine: false,
            at,
            body: { kind: "notice", text: words(names, change.what) },
            change: true,
        });
    }
    return list;
}
