import { describe, expect, it } from "vitest";
import { DemoSource } from "./demo.ts";
import { reportOn } from "../domain/report.ts";

describe("a problem report", () => {
    const { chats, merged, networks, accounts } = new DemoSource(1_760_000_000_000, 10).snapshot();
    const facts = { browser: "Invented 1.0", changes: "on", status: "live", storedBytes: 12_300_000, unsent: 2 };
    const report = reportOn({ chats, merged, networks, accounts }, facts);

    it("counts what is there", () => {
        expect(report).toContain(`Chats: ${chats.length}`);
        expect(report).toContain("Merged chats: 1");
        expect(report).toContain("Not sent: 2");
        expect(report).toContain("Stored in this browser: 12 MB");
        expect(report).toContain("Browser: Invented 1.0");
    });
    it("names no chat, person, network, account or message", () => {
        const names = [
            ...chats.flatMap((c) => [c.id, c.name, c.preview, ...c.participants.flatMap((p) => [p.id, p.name])]),
            ...networks.map((n) => n.name),
            ...accounts.map((a) => a.id),
        ].filter((x) => x.length > 3);
        expect(names.length).toBeGreaterThan(50);
        for (const name of names) expect(report).not.toContain(name);
    });
});
