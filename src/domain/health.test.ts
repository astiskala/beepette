import { describe, expect, it } from "vitest";
import { healthOf, overall, type Area, type Known } from "./health.ts";

const fine: Known = {
    connection: { kind: "live", ended: false, online: true },
    verified: true,
    storage: { failing: false, used: 0.1 },
    index: { cleared: false, unfinished: false },
    unsent: [],
};
const check = (area: Area, more: Partial<Known>) => healthOf({ ...fine, ...more }).find((c) => c.area === area);
const connection = (more: Partial<Known["connection"]>) =>
    check("connection", { connection: { ...fine.connection, ...more } });

describe("connection health", () => {
    it("finds nothing wrong when all is well", () => {
        const checks = healthOf(fine);
        expect(checks.map((c) => [c.area, c.condition])).toEqual([
            ["connection", "healthy"],
            ["encryption", "healthy"],
            ["storage", "healthy"],
            ["search", "healthy"],
            ["outbox", "healthy"],
        ]);
        expect(overall(checks)).toBe("healthy");
    });
    it("tells the ways apart in which there is no connection", () => {
        expect(connection({ kind: "connecting" })).toMatchObject({ condition: "connecting" });
        expect(connection({ kind: "connecting", syncing: true })).toMatchObject({ condition: "syncing" });
        expect(connection({ kind: "offline" })).toMatchObject({
            condition: "disconnected",
            says: "Beeper can't be reached",
        });
        expect(connection({ kind: "offline", online: false })).toMatchObject({ says: "This device is offline" });
        expect(connection({ kind: "offline", stuck: true })).toMatchObject({
            condition: "attention",
            remedy: "reload",
        });
        expect(connection({ kind: "offline", ended: true })).toEqual({
            area: "connection",
            condition: "attention",
            says: "This session has ended",
        });
        // The browser has a network again, but that isn't an answer from Beeper.
        expect(connection({ kind: "offline", online: true })).toMatchObject({ condition: "disconnected" });
    });
    it("asks to verify only when it is known that this is needed", () => {
        expect(check("encryption", { verified: false })).toMatchObject({ condition: "attention", remedy: "verify" });
        const unsure = check("encryption", { verified: undefined });
        expect(unsure).toMatchObject({ condition: "unknown" });
        expect(unsure).not.toHaveProperty("remedy");
    });
    it("offers to unlock older messages only once the browser is verified", () => {
        const locked = check("encryption", { backupLocked: true });
        expect(locked).toMatchObject({ condition: "attention", remedy: "unlock" });
        expect(check("encryption", { backupLocked: false })).toMatchObject({ condition: "healthy" });
        expect(check("encryption", { verified: false, backupLocked: true })).toMatchObject({ remedy: "verify" });
    });
    it("only says that saving works when that was seen", () => {
        const offline = { ...fine.connection, kind: "offline" as const };
        expect(check("storage", { storage: { failing: true } })).toMatchObject({ condition: "attention" });
        expect(check("storage", { storage: { failing: false, used: 0.95 } })).toMatchObject({ condition: "degraded" });
        expect(check("storage", { storage: { failing: false } })).toMatchObject({ condition: "healthy" });
        expect(check("storage", { connection: offline })).toMatchObject({ condition: "unknown" });
        expect(check("storage", { connection: offline, storage: { failing: true } })).toMatchObject({
            condition: "attention",
        });
    });
    it("follows the search index", () => {
        const index = { cleared: false, unfinished: false };
        expect(check("search", { index: undefined })).toMatchObject({ condition: "unknown" });
        expect(check("search", { index: { ...index, cleared: true } })).toMatchObject({
            condition: "degraded",
        });
        expect(check("search", { index: { ...index, unfinished: true } })).toMatchObject({ condition: "degraded" });
        expect(check("search", { index: { ...index, progress: { done: 1, total: 3 } } })).toMatchObject({
            condition: "syncing",
            says: "Reading messages: 1 of 3 chats",
        });
    });
    it("keeps certain failures and doubt apart, and blames nobody for a message that isn't confirmed", () => {
        expect(check("outbox", { unsent: ["failed", "blocked", "unknown", "unknown"] })).toMatchObject({
            condition: "attention",
            says: "1 message not sent, 2 messages may not be sent",
            remedy: "outbox",
        });
        const held = { unsent: ["held" as const] };
        expect(check("outbox", held)).toMatchObject({ condition: "healthy", says: "1 message on the way" });
    });
    it("goes by the worst of all", () => {
        const worst = (more: Partial<Known>) => overall(healthOf({ ...fine, ...more }));
        expect(worst({ unsent: ["failed"], index: undefined })).toBe("attention");
        expect(worst({ connection: { kind: "offline", ended: false, online: true } })).toBe("disconnected");
        expect(worst({ connection: { kind: "connecting", ended: false, online: true } })).toBe("connecting");
        expect(worst({ index: undefined })).toBe("unknown");
    });
});
