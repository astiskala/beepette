import { describe, expect, it } from "vitest";
import {
    behind,
    explain,
    explainMissing,
    isBad,
    listedIn,
    progressOf,
    standingIn,
    standingOf,
    STANDINGS,
    type Around,
    type Standing,
} from "./standing.ts";
import type { Body, Message } from "./types.ts";
import type { Stage, Unsent } from "./unsent.ts";

const message = (more: Partial<Message> = {}): Message => ({
    id: "$1",
    chatId: "a",
    senderId: "me",
    senderName: "You",
    mine: true,
    at: 1,
    body: { kind: "text", text: "Hello" },
    ...more,
});
const queued = (delivery: Message["delivery"], more: Partial<Message> = {}): Message =>
    message({ id: "queued-q", queuedId: "q", ...(delivery ? { delivery } : {}), ...more });
const listed = (m: Message, stage: Stage): Unsent => ({ message: m, accountId: "wa", stage });
const around = (more: Partial<Around> = {}): Around => ({
    place: "WhatsApp",
    connection: { live: true, ended: false, text: "Up to date" },
    verified: true,
    ...more,
});
const offline = { live: false, ended: false, text: "Offline. Trying again" };

describe("how a message stands", () => {
    it("says nothing about messages of others, or without a report", () => {
        expect(standingOf(message({ mine: false, delivery: "sent" }), undefined)).toBeUndefined();
        expect(standingOf(message(), undefined)).toBeUndefined();
    });

    it("takes from the outbox only what the message can't know", () => {
        const waiting = queued("waiting");
        expect(standingOf(waiting, undefined)).toBe("waiting");
        expect(standingOf(waiting, listed(waiting, "blocked"))).toBe("blocked");
        expect(standingOf(message({ delivery: "accepted" }), listed(message(), "held"))).toBe("held");
        expect(standingOf(message({ delivery: "sending" }), listed(message(), "held"))).toBe("held");
    });

    it("never lets an older entry in the outbox hide what became of a message since", () => {
        for (const delivery of ["sending", "failed", "unknown"] as const) {
            expect(standingOf(queued(delivery), listed(queued("waiting"), "blocked"))).toBe(delivery);
        }
        for (const delivery of ["sent", "delivered", "failed"] as const) {
            expect(standingOf(message({ delivery }), listed(message(), "held"))).toBe(delivery);
        }
    });

    it("says of a deletion only that it went wrong", () => {
        const body: Body = { kind: "deleted" };
        expect(standingOf(message({ body, delivery: "delivered" }), undefined)).toBeUndefined();
        const failed = message({ body, delivery: "failed", problem: "It may still show on the network" });
        const { label, says, steps } = explain(failed, "failed", around());
        expect([label, says, steps]).toEqual(["Not deleted", "It may still show on the network", []]);
    });

    it("tells a queued edit from the message it changes, and the same id in other chats apart", () => {
        const edit = message({ queuedId: "q", delivery: "waiting", edited: true });
        const outbox = [listed(message({ chatId: "b" }), "failed"), listed(edit, "waiting")];
        expect(listedIn(outbox, message())).toBeUndefined();
        expect(listedIn(outbox, edit)?.stage).toBe("waiting");
    });
});

it("keeps for the list how far a message came, unless the preview already says that it failed", () => {
    const seen = ["Dana"];
    expect(progressOf(message({ delivery: "sent", seen }))).toEqual({ id: "$1", delivery: "sent", seen });
    expect(progressOf(message({ delivery: "failed", seen }))).toBeUndefined();
    expect(progressOf(message({ mine: false, delivery: "sent" }))).toBeUndefined();
    const outbox = [listed(message({ chatId: "b" }), "held")];
    expect(standingIn("b", { id: "$1", delivery: "accepted" }, outbox)).toBe("held");
    expect(standingIn("b", { id: "$1", delivery: "sent" }, outbox)).toBe("sent");
    expect(standingIn("a", { id: "$1", delivery: "accepted" }, outbox)).toBe("accepted");
});

it("finds the message that holds up the others, only in the same chat and only one that is queued", () => {
    const outbox = [
        listed(queued("unknown", { chatId: "b", queuedId: "other" }), "unknown"),
        listed(message({ delivery: "failed" }), "failed"),
        listed(queued("unknown", { queuedId: "first" }), "unknown"),
        listed(queued("failed", { queuedId: "second" }), "failed"),
        listed(queued("waiting"), "blocked"),
    ];
    expect(behind(outbox, queued("waiting"))?.queuedId).toBe("first");
    expect(behind(outbox, queued("waiting", { chatId: "c" }))).toBeUndefined();
});

describe("what a standing means", () => {
    const all = Object.keys(STANDINGS) as Standing[];

    it("offers another try only for one that failed or may not have left, and never for what Beeper has", () => {
        for (const standing of all) {
            expect(explain(queued("waiting"), standing, around()).steps.includes("retry")).toBe(isBad(standing));
            expect(explain(message(), standing, around()).steps).toEqual([]);
        }
    });

    it("says that one without an answer may arrive twice, and never that it failed", () => {
        const { label, says } = explain(queued("unknown"), "unknown", around());
        expect(label).toBe("May not be sent");
        expect(says).toContain("it may arrive twice");
        const again = explain(queued("unknown", { problem: "Beeper didn't allow it." }), "unknown", around());
        expect(again.says).toMatch(/^Beeper didn't allow it\. .*earlier try.*Check in Beeper/);
        expect(explain(queued("unknown", { edited: true }), "unknown", around()).label).toBe("Edit may not be sent");
    });

    it("never calls a message refused when the network only gave no answer in time", () => {
        const late = message({ delivery: "unknown", problem: "No answer in time" });
        const { label, says, steps } = explain(late, "unknown", around());
        expect(label).toBe("May not be sent");
        expect(says).toMatch(/can't tell whether it got to WhatsApp\. No answer in time\. Check there before/);
        expect(steps).toEqual([]);
    });

    it("tells what waits for a connection from what waits for another message", () => {
        const m = queued("waiting");
        expect(explain(m, "waiting", around())).toMatchObject({ says: "It goes out by itself.", steps: ["drop"] });
        expect(explain(m, "waiting", around({ connection: offline }))).toMatchObject({
            says: "It goes out once Beeper can be reached.",
            steps: ["drop", "health"],
        });
        const ended = { live: false, ended: true, text: "This session has ended" };
        expect(explain(m, "waiting", around({ connection: ended })).says).toBe(
            "It stays here. This session has ended.",
        );
        expect(explain(m, "blocked", around()).steps).toEqual(["earlier", "drop"]);
    });

    it("blames the network only for what it reported", () => {
        const failed = message({ delivery: "failed", problem: "Not connected" });
        expect(explain(failed, "failed", around()).says).toBe(
            "Beeper has it, but reports that it didn't get to WhatsApp. Not connected. Check there before you write it again, or it may arrive twice.",
        );
        expect(explain(queued("failed", { problem: "It's too big." }), "failed", around()).says).toBe("It's too big.");
        expect(explain(queued("failed"), "failed", around()).says).toBe("The reason isn't known.");
        for (const standing of ["held", "accepted"] as const) {
            expect(explain(message(), standing, around()).says).not.toMatch(/fail|turned|problem/);
        }
    });

    it("promises no more than the network said", () => {
        expect(explain(message(), "accepted", around()).says).toContain("some networks never do");
        expect(explain(message(), "sent", around()).says).toContain("hasn't said whether it reached");
        expect(explain(message(), "sent", around({ place: "the network" })).says).toMatch(/^The network has it/);
    });

    it("offers no other try without a clear network, and says why once", () => {
        const closed = "This chat has no network recorded.";
        const m = queued("failed", { problem: "It's too big." });
        expect(explain(m, "failed", around({ closed }))).toMatchObject({ note: closed, steps: ["drop"] });
        const same = explain(queued("failed", { problem: closed }), "failed", around({ closed }));
        expect(same.says).toBe(closed);
        expect(same.note).toBeUndefined();
    });

    it("leads to verifying where this browser can't send", () => {
        expect(explain(queued("failed"), "failed", around({ verified: false })).steps).toEqual(["drop", "verify"]);
        expect(explain(queued("failed"), "failed", around({ verified: undefined })).steps).toEqual(["drop"]);
    });
});

it("explains why a message has no words, and how to get them if there is a way", () => {
    const locked = message({ mine: false, body: { kind: "locked", reason: "No key yet." } });
    expect(explainMissing(locked, false)).toMatchObject({ says: "No key yet.", steps: ["verify"] });
    expect(explainMissing(locked, false)?.note).toContain("Verify this browser");
    expect(explainMissing(locked, true)?.steps).toEqual(["health"]);
    expect(explainMissing(locked, true)?.note).not.toContain("Verify");
    expect(explainMissing(message({ body: { kind: "deleted" } }), true)?.label).toBe("Message deleted");
    expect(explainMissing(message({ body: { kind: "deleted", expired: true } }), true)?.label).toBe(
        "Message disappeared",
    );
    expect(explainMissing(message(), true)).toBeUndefined();
});
