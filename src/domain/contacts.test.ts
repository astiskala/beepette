import { expect, it } from "vitest";
import { contactsIn } from "./contacts.ts";
import { isContact } from "./shared.ts";
import type { Media } from "./types.ts";

const card = (...lines: string[]) => ["BEGIN:VCARD", "VERSION:3.0", ...lines, "END:VCARD", ""].join("\r\n");

it("reads a name, a company, numbers and addresses", () => {
    const text = card(
        "N:Reyes;Dana;;;",
        "FN:Dana Reyes",
        "ORG:Harbour Studio;Keys",
        "item1.TEL;waid=15550100001:+1 555 010 0001",
        "item1.X-ABLabel:Mobile",
        "TEL;type=WORK;type=VOICE:+1 555 010 0002",
        "EMAIL;type=INTERNET:dana@example.com",
    );
    expect(contactsIn(text)).toEqual([
        {
            name: "Dana Reyes",
            company: "Harbour Studio",
            ways: [
                { kind: "phone", value: "+1 555 010 0001" },
                { kind: "phone", value: "+1 555 010 0002" },
                { kind: "email", value: "dana@example.com" },
            ],
        },
    ]);
});

it("reads several cards in one file, and a number written as a link", () => {
    const newer = ["BEGIN:VCARD", "VERSION:4.0", "FN:Bo", "TEL;VALUE=uri:tel:+1-555-0100", "END:VCARD"].join("\n");
    expect(contactsIn(card("FN:Al\\, Jr") + newer)).toEqual([
        { name: "Al, Jr", ways: [] },
        { name: "Bo", ways: [{ kind: "phone", value: "+1-555-0100" }] },
    ]);
});

it("names a card after its company or number when it has no name, and leaves out an empty one", () => {
    expect(contactsIn(card("ORG:Bike shop"))).toEqual([{ name: "Bike shop", ways: [] }]);
    expect(contactsIn(card("TEL:123"))).toEqual([{ name: "123", ways: [{ kind: "phone", value: "123" }] }]);
    expect(contactsIn(card())).toEqual([]);
    expect(contactsIn("")).toEqual([]);
});

it("refuses what isn't a contact card", () => {
    expect(() => contactsIn("junk")).toThrow();
});

it("knows a contact card by its name when nobody said what kind of file it is", () => {
    const file = { kind: "file", name: "Harbour Vans.vcf", bytes: 98 } as Media;
    for (const mime of ["text/vcard", "text/x-vcard", "", "text/plain", "application/octet-stream"]) {
        expect(isContact({ ...file, mime })).toBe(true);
    }
    expect(isContact({ ...file, mime: "application/octet-stream", name: "Vans.pdf" })).toBe(false);
    expect(isContact({ ...file, mime: "image/png" })).toBe(false);
});
