import { expect, it } from "vitest";
import { allowsFrom } from "./bridgeCalls.ts";

it("reads the ways to find people and what a group needs", () => {
    const answer = {
        resolve_identifier: { create_dm: true, lookup_phone: true, contact_list: true, search: false },
        group_creation: {
            group: {
                type_description: "a group chat",
                name: { allowed: true, required: true, max_length: 32 },
                participants: { allowed: true, required: true, min_length: 2, max_length: 200 },
                disappear: { allowed: true },
            },
        },
    };
    expect(allowsFrom(answer)).toEqual({
        contacts: true,
        ways: { phone: true, anyPhone: false, email: false, username: false, search: false },
        group: { least: 2, most: 200, name: { required: true, least: 0, most: 32 } },
    });
});

it("takes a group without lengths or a name, which still has someone else in it", () => {
    const group = { participants: { allowed: true, max_length: 0 } };
    expect(allowsFrom({ group_creation: { group } }).group).toEqual({ least: 1 });
});

it("offers nothing that a bridge doesn't declare, or that needs more than Beepette asks for", () => {
    expect(allowsFrom({})).toEqual({ contacts: false });
    expect(allowsFrom({ resolve_identifier: { create_dm: "yes", lookup_phone: true }, group_creation: [] })).toEqual({
        contacts: false,
    });
    for (const group of [
        {},
        { participants: { allowed: false } },
        { participants: { allowed: true }, topic: { allowed: true, required: true } },
        { participants: { allowed: true }, name: { required: true } },
    ]) {
        expect(allowsFrom({ group_creation: { group } })).toEqual({ contacts: false });
    }
});
