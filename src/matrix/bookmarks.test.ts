import type { MatrixClient } from "matrix-js-sdk";
import { describe, expect, it, vi } from "vitest";
import type { Bookmark } from "../domain/bookmarks.ts";
import { Bookmarks } from "./bookmarks.ts";
import { CHAT, FRIEND, people, raw, receive, testClient, testRoom, text } from "./testing.ts";
import type { Json } from "../beeper/formats.ts";

const markOf = (e: Json, chatId = CHAT): Bookmark => ({ chatId, id: String(e.event_id), at: 1 });
const deleting = (e: Json): Json => raw("m.room.redaction", FRIEND, { redacts: e.event_id }, { redacts: e.event_id });
/** Storage in memory, with what is in it. */
const storage = (list?: Bookmark[]) => {
    const disk = { list, read: () => Promise.resolve(disk.list), write: vi.fn() };
    disk.write.mockImplementation((next: Bookmark[]) => {
        disk.list = next;
        return Promise.resolve();
    });
    return disk;
};
/** Tells the list what the client would, once an event is in the room. */
const tell = (client: MatrixClient, name: string, ...args: unknown[]) =>
    (client as unknown as { emit: (name: string, ...args: unknown[]) => void }).emit(name, ...args);

describe("bookmarks", () => {
    const one: Bookmark = { chatId: CHAT, id: "$one", at: 1 };
    const two: Bookmark = { chatId: CHAT, id: "$two", at: 2 };

    it("are kept as places only, and each once", async () => {
        const disk = storage([one]);
        const marks = new Bookmarks(disk);
        await marks.set({ ...two, text: "words" } as Bookmark, true);
        await marks.set(two, true);
        expect(disk.list).toEqual([one, two]);
        expect(disk.write).toHaveBeenCalledOnce();
        await marks.set(one, false);
        expect([marks.list, disk.list, await marks.open()]).toEqual([[two], [two], [two]]);
    });
    it("aren't replaced when the saved ones can't be read, and are read again next time", async () => {
        const disk = storage([one]);
        const read = vi.spyOn(disk, "read").mockRejectedValueOnce(new Error("closed"));
        const marks = new Bookmarks(disk);
        await expect(marks.set(two, true)).rejects.toThrow("Couldn't open your bookmarks.");
        expect(disk.list).toEqual([one]);
        await marks.set(two, true);
        expect(disk.list).toEqual([one, two]);
        expect(read).toHaveBeenCalledTimes(2);
    });
    it("go back to how they were when they can't be saved", async () => {
        const disk = storage([one]);
        const marks = new Bookmarks(disk);
        disk.write.mockRejectedValue(new Error("full"));
        await expect(marks.set(two, true)).rejects.toThrow("couldn't save");
        await expect(marks.set(one, false)).rejects.toThrow("couldn't save");
        expect(marks.list).toEqual([one]);
    });
    it("go when their message is deleted, and stay on the others", async () => {
        const client = testClient();
        const [a, b] = [text(FRIEND, "the van"), text(FRIEND, "the keys")];
        const room = await testRoom(client, [...people(), a, b]);
        const disk = storage([markOf(a), markOf(b), markOf(a, "!elsewhere:s")]);
        const marks = new Bookmarks(disk);
        const changed = vi.fn();
        marks.attach(client, changed);
        await marks.open();
        expect(marks.list).toHaveLength(3);
        changed.mockClear();
        await receive(room, [deleting(a)]);
        tell(client, "Room.timeline", undefined, room);
        await marks.flush();
        expect(disk.list).toEqual([markOf(b), markOf(a, "!elsewhere:s")]);
        expect(changed).toHaveBeenCalledOnce();
    });
    it("go when the message was deleted before they were read", async () => {
        const client = testClient();
        const a = text(FRIEND, "the van");
        await testRoom(client, [...people(), a, deleting(a)]);
        const marks = new Bookmarks(storage([markOf(a)]));
        marks.attach(client, vi.fn());
        await marks.open();
        expect(marks.list).toEqual([]);
    });
    it("go when the message turns out to disappear, or the chat was left", async () => {
        const client = testClient();
        const [a, b] = [
            text(FRIEND, "for a day", { "com.beeper.disappearing_timer": { type: "after_send", timer: 86_400_000 } }),
            text(FRIEND, "for good"),
        ];
        const room = await testRoom(client, [...people(), a, b]);
        const marks = new Bookmarks(storage([markOf(a), markOf(b)]));
        marks.attach(client, vi.fn());
        await marks.open();
        expect(marks.list).toEqual([markOf(b)]);
        room.updateMyMembership("leave");
        tell(client, "Room.myMembership", room);
        expect(marks.list).toEqual([]);
    });
});
