// @vitest-environment happy-dom
import type { MatrixClient } from "matrix-js-sdk";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Json } from "../beeper/formats.ts";
import { Outbox, type Outcome, type Queued } from "../domain/outbox.ts";
import type { Chat } from "../domain/types.ts";
import { Expiry } from "./latest.ts";
import { BOT, bridged, CHAT, FRIEND, ME, people, raw, STRANGER, testClient, testRoom } from "./testing.ts";
import { CONFIRMS_WITHIN, LEAVES_WITHIN, unconfirmedIn, UnsentList } from "./unsent.ts";

const NOW = 1_800_000_000_000;
const DAY = 24 * 60 * 60_000;
let client: MatrixClient;
beforeEach(() => {
    client = testClient();
});
afterEach(() => {
    vi.useRealTimers();
});

const message = (sender: string, id: string, at = NOW, more: Json = {}): Json =>
    raw(
        "m.room.message",
        sender,
        { msgtype: "m.text", body: id },
        { event_id: `$${id}`, origin_server_ts: at, ...more },
    );
/** A message of the person's own, sent this long ago, from here unless told otherwise. */
const own = (id: string, ago: number, txn = `beepette-${id}`): Json =>
    message(ME, id, NOW - ago, { unsigned: { transaction_id: txn } });
const report = (id: string, status: string, more: Json = {}, sender = BOT): Json =>
    raw("com.beeper.message_send_status", sender, {
        "m.relates_to": { rel_type: "m.reference", event_id: `$${id}` },
        status,
        ...more,
    });
/** What is found in a chat with these messages, as "id stage". */
async function found(...events: Json[]): Promise<string[]> {
    const room = await testRoom(client, [...people(), bridged(), ...events]);
    return unconfirmedIn(room, ME, (e) => e.getType() === "m.room.message", NOW).found.map(
        ({ message, stage }) => `${message.id} ${stage}`,
    );
}
const OLD = CONFIRMS_WITHIN + 1000;

it("says nothing about silence in a chat whose network never confirms", async () => {
    expect(await found(own("a", OLD), own("b", OLD))).toEqual([]);
});

it("holds what stays unconfirmed in a chat whose network confirms others", async () => {
    expect(await found(own("a", OLD), report("a", "SUCCESS"), own("b", OLD))).toEqual(["$b held"]);
});

it("gives the network a moment first", async () => {
    expect(await found(own("a", OLD), report("a", "SUCCESS"), own("b", 1000))).toEqual([]);
});

it("leaves out what was written in the network's own app, which gets no report", async () => {
    const elsewhere = own("b", OLD, "other");
    expect(await found(own("a", OLD), report("a", "SUCCESS"), elsewhere)).toEqual([]);
});

it("holds what the bridge says is still on its way", async () => {
    expect(await found(own("a", OLD), report("a", "PENDING"))).toEqual(["$a held"]);
});

it("lists what the network turned down, until the person writes there again", async () => {
    const down = [own("a", OLD), report("a", "FAIL_PERMANENT")];
    expect(await found(...down)).toEqual(["$a failed"]);
    expect(await found(...down, message(FRIEND, "hello"))).toEqual(["$a failed"]);
    expect(await found(...down, own("b", 1000))).toEqual([]);
});

it("lists what may not have arrived as uncertain, not as failed", async () => {
    const late = report("a", "FAIL_RETRIABLE", { reason: "m.event_too_old" });
    expect(await found(own("a", OLD), late)).toEqual(["$a unknown"]);
});

it("keeps a failure that was reported after the next message was written", async () => {
    expect(await found(own("a", OLD), own("b", 1000), report("a", "FAIL_PERMANENT"))).toEqual(["$a failed"]);
});

it("believes only the bridge", async () => {
    expect(await found(own("a", OLD), report("a", "FAIL_PERMANENT", {}, STRANGER))).toEqual([]);
});

it("leaves out others' messages, deleted ones, and those of long ago", async () => {
    const gone = raw("m.room.redaction", ME, { redacts: "$b" }, { redacts: "$b" });
    expect(
        await found(
            message(FRIEND, "t"),
            report("t", "FAIL_PERMANENT"),
            own("old", 8 * DAY),
            report("old", "FAIL_PERMANENT"),
            own("b", OLD),
            report("b", "FAIL_PERMANENT"),
            gone,
        ),
    ).toEqual([]);
});

/** A queue and the list made from it. What it sends gets no answer until the test gives one. */
function queueWith(...items: Pick<Queued, "id" | "state">[]) {
    const answers: ((o: Outcome) => void)[] = [];
    const sent: string[] = [];
    const looks: string[] = [];
    const nothing = () => undefined;
    const box = new Outbox({
        save: () => Promise.resolve(),
        secure: () => Promise.resolve(),
        deliver: ({ id }) => {
            sent.push(id);
            return new Promise((done) => answers.push(done));
        },
        dropped: nothing,
        finished: nothing,
        changed: nothing,
        trouble: nothing,
    });
    const restored = items.map((i): Queued => ({ chatId: CHAT, accountId: "wa", text: i.id, at: 1, ...i }));
    box.restore(restored);
    const list = new UnsentList(box, new Expiry((id) => looks.push(id)), () => true);
    const stages = () => list.list(ME, { chats: [], accounts: [] })?.map((u) => `${u.message.queuedId} ${u.stage}`);
    return { box, sent, looks, stages, list };
}
const fresh = (id: string) => ({ id, chatId: CHAT, accountId: "wa", text: id, at: 1 });

it("lists what an earlier visit left behind, and sends none of it by being read", async () => {
    const { box, sent, stages } = queueWith({ id: "a", state: "sending" }, { id: "b", state: "waiting" });
    box.setOnline(true);
    for (let i = 0; i < 3; i++) expect(stages()).toEqual(["a unknown", "b failed"]);
    await new Promise((r) => setTimeout(r, 20));
    expect(sent).toEqual([]);
});

it("doesn't list a message that only just began to leave, but looks again soon", async () => {
    vi.useFakeTimers();
    const { box, looks, stages } = queueWith();
    box.setOnline(true);
    box.add(fresh("a"));
    await vi.advanceTimersByTimeAsync(0);
    expect(stages()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(LEAVES_WITHIN);
    expect([looks, stages()]).toEqual([[CHAT], ["a sending"]]);
});

it("lists what is written without a connection at once", () => {
    const { box, stages } = queueWith();
    box.add(fresh("a"));
    expect(stages()).toEqual(["a waiting"]);
});

it("shows a message as blocked when it is tried again behind another", () => {
    const { box, stages } = queueWith({ id: "a", state: "sending" }, { id: "b", state: "waiting" });
    box.setOnline(true);
    box.retry("b");
    expect(stages()).toEqual(["a unknown", "b blocked"]);
});

it("names the account a message was fixed to, not the one its chat has now", () => {
    const { list } = queueWith({ id: "a", state: "failed" });
    const route = { state: "clear", accountId: "other" } as const;
    const chats = [{ id: CHAT, route } as Chat];
    expect(list.list(ME, { chats, accounts: [] })?.[0]?.accountId).toBe("wa");
});
