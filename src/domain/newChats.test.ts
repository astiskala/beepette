import { describe, expect, it } from "vitest";
import { groupProblem, lacksCountryCode, lookupFor } from "./newChats.ts";

describe("finding someone", () => {
    it("asks for a phone number without what people put between its digits", () => {
        expect(lookupFor(" +65 (5550) 01-00 ", { phone: true })).toEqual({ exact: "+6555500100" });
    });

    it("needs the country code, unless the network takes any number", () => {
        expect(lookupFor("5550 0100", { phone: true, search: true })).toEqual({});
        expect(lacksCountryCode("5550 0100", { phone: true })).toBe(true);
        expect(lookupFor("5550 0100", { anyPhone: true })).toEqual({ exact: "55500100" });
        expect(lacksCountryCode("5550 0100", { phone: true, anyPhone: true })).toBe(false);
        expect(lacksCountryCode("+65 5550 0100", { phone: true })).toBe(false);
        expect(lacksCountryCode("Dara", { phone: true })).toBe(false);
    });

    it("asks for a username, an email address or a name only where the network can", () => {
        expect(lookupFor("@dara.01", { username: true })).toEqual({ exact: "@dara.01" });
        expect(lookupFor("dara", { username: true, search: true })).toEqual({ exact: "dara", like: "dara" });
        expect(lookupFor("dara lim", { username: true, search: true })).toEqual({ like: "dara lim" });
        expect(lookupFor("dara@example.com", { username: true })).toEqual({});
        expect(lookupFor("dara@example.com", { email: true })).toEqual({ exact: "dara@example.com" });
        expect(lookupFor("dara", { phone: true })).toEqual({});
        expect(lookupFor(" ", { username: true, search: true })).toEqual({});
    });
});

describe("a new group", () => {
    it("needs enough people, and not too many", () => {
        expect(groupProblem({ least: 1 }, "", 0)).toBe("Choose at least 1 person.");
        expect(groupProblem({ least: 2, most: 3 }, "", 1)).toBe("Choose at least 2 people.");
        expect(groupProblem({ least: 2, most: 3 }, "", 3)).toBeUndefined();
        expect(groupProblem({ least: 2, most: 3 }, "", 4)).toBe("Choose at most 3 people.");
    });

    it("needs a name only where the network does, and counts its length in bytes", () => {
        const name = { required: true, least: 3, most: 6 };
        expect(groupProblem({ least: 1, name }, "  ", 1)).toBe("Give the group a name.");
        expect(groupProblem({ least: 1, name }, "ab", 1)).toBe("This name is too short.");
        expect(groupProblem({ least: 1, name }, " abcdef ", 1)).toBeUndefined();
        expect(groupProblem({ least: 1, name }, "ééé", 1)).toBeUndefined();
        expect(groupProblem({ least: 1, name }, "éééé", 1)).toBe("This name is too long.");
        expect(groupProblem({ least: 1, name: { ...name, required: false } }, "", 1)).toBeUndefined();
    });
});
