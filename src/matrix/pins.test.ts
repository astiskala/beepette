import * as sdk from "matrix-js-sdk";
import { expect, it, vi } from "vitest";
import { PinOrder } from "./pins.ts";
import { state, testClient, testRoom } from "./testing.ts";

const TYPE = "com.beeper.favourites_order";

/** A client with three pinned chats, and a server that keeps the order it is given. */
async function pinned(content: object) {
    const client = testClient();
    for (const id of ["!a:s", "!b:s", "!c:s"]) {
        (await testRoom(client, [], id)).addTags(
            new sdk.MatrixEvent({ type: "m.tag", content: { tags: { "m.favourite": {} } } }),
        );
    }
    const keep = (c: object) => client.store.storeAccountDataEvents([new sdk.MatrixEvent({ type: TYPE, content: c })]);
    keep(content);
    const set = vi.spyOn(client, "setAccountData").mockImplementation((_type, c) => {
        keep(c);
        return Promise.resolve({});
    });
    const pins = new PinOrder();
    const shown = () => [...pins.places(client)].sort((a, b) => a[1] - b[1]).map(([id]) => id);
    return { client, keep, set, pins, shown };
}

it("saves a new order, and keeps what else the record holds", async () => {
    const { client, set, pins } = await pinned({ Inbox: ["!a:s", "!gone:s", "!b:s"], Work: ["!x:s"], v: 2 });
    await pins.arrange(client, ["!c:s", "!b:s", "!a:s"], () => undefined);
    expect(set.mock.calls).toEqual([[TYPE, { Inbox: ["!c:s", "!gone:s", "!b:s", "!a:s"], Work: ["!x:s"], v: 2 }]]);
});

it("shows the new order at once, and the old one again when saving fails", async () => {
    const { client, set, pins, shown } = await pinned({ Inbox: ["!a:s", "!b:s", "!c:s"] });
    set.mockRejectedValue(new sdk.ConnectionError("offline"));
    const seen: string[][] = [];
    await expect(pins.arrange(client, ["!b:s", "!a:s", "!c:s"], () => seen.push(shown()))).rejects.toThrow(
        "Can't reach Beeper.",
    );
    expect(seen).toEqual([
        ["!b:s", "!a:s", "!c:s"],
        ["!a:s", "!b:s", "!c:s"],
    ]);
});

it("saves two quick moves one after the other, on top of what another device pinned meanwhile", async () => {
    const { client, keep, set, pins, shown } = await pinned({ Inbox: ["!a:s", "!b:s"] });
    let answer: ((v: Record<string, never>) => void) | undefined;
    set.mockImplementationOnce(() => new Promise((r) => (answer = r)));
    const first = pins.arrange(client, ["!b:s", "!a:s"], () => undefined);
    const second = pins.arrange(client, ["!a:s", "!b:s"], () => undefined);
    await vi.waitFor(() => expect(set).toHaveBeenCalledTimes(1));
    expect(shown()).toEqual(["!a:s", "!b:s"]);
    keep({ Inbox: ["!b:s", "!a:s", "!c:s"] });
    answer?.({});
    await Promise.all([first, second]);
    expect(set.mock.lastCall?.[1]).toEqual({ Inbox: ["!a:s", "!b:s", "!c:s"] });
});

it("counts a merged chat that is pinned but not in the saved order yet, after the ones that are", async () => {
    const { client, pins } = await pinned({ Inbox: ["!b:s", "!a:s"] });
    const by = { sender: client.getSafeUserId() };
    const room = await testRoom(
        client,
        [
            { ...state("m.room.create", { type: "com.beeper.union" }), ...by },
            { ...state("m.space.child", { via: ["s"] }, "!d:s"), ...by },
        ],
        "!union:s",
    );
    expect(pins.places(client).has("!d:s")).toBe(false);
    room.addTags(new sdk.MatrixEvent({ type: "m.tag", content: { tags: { "m.favourite": { order: 0.5 } } } }));
    const places = pins.places(client);
    expect(places.get("!d:s")).toBeGreaterThan(places.get("!a:s") ?? Infinity);
});
