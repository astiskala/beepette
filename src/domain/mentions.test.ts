import { describe, expect, it } from "vitest";
import { peopleIn, queryAt, suggest } from "./mentions.ts";
import { parseMarkers, toMarkers } from "./rich.ts";
import type { Participant } from "./types.ts";

const sam = { id: "1", name: "Sam" };
const samLee = { id: "2", name: "Sam Lee" };
const zoe = { id: "3", name: "Zoë Marsh" };
const mention = (p: { id: string; name: string }) => ({ tag: "mention", person: p.id, children: [`@${p.name}`] });
const tagged = (text: string, people = [sam, samLee, zoe]) => parseMarkers(text, ["mention", "b", "code"], people);

describe("mentions in what was typed", () => {
    it("become part of the message, the longest name first", () => {
        expect(tagged("Hi @Sam Lee, ask @Sam")).toEqual([
            { tag: "p", children: ["Hi ", mention(samLee), ", ask ", mention(sam)] },
        ]);
        expect(tagged("**@Zoë Marsh**!")).toEqual([
            { tag: "p", children: [{ tag: "b", children: [mention(zoe)] }, "!"] },
        ]);
    });
    it("need the whole name, and stay as text in code, addresses and mail", () => {
        for (const text of ["@Sammy", "me@Sam", "https://x.example/@Sam", "@Ann"]) expect(tagged(text)).toBeUndefined();
        expect(tagged("`@Sam`")).toEqual([{ tag: "p", children: [{ tag: "code", children: ["@Sam"] }] }]);
    });
    it("tell nobody when two people with the name were picked, or the network has no mentions", () => {
        expect(tagged("@Sam", [sam, { id: "9", name: "Sam" }])).toBeUndefined();
        expect(parseMarkers("@Sam", ["b"], [sam])).toBeUndefined();
    });
    it("come back for editing with the people they name", () => {
        const rich = tagged("Hi @Sam Lee")!;
        expect(toMarkers(rich)).toBe("Hi @Sam Lee");
        expect(peopleIn(rich)).toEqual([samLee]);
        // Other apps leave the sign out.
        const other = [{ tag: "mention" as const, person: "1", children: ["Sam"] }];
        expect([toMarkers(other), peopleIn(other)]).toEqual(["@Sam", [sam]]);
    });
});

describe("finding who to mention", () => {
    const person = (p: { id: string; name: string }, role: Participant["role"] = "person") => ({ ...p, role });
    const all = [person(zoe), person(sam), person(samLee), person({ id: "b", name: "Sam bot" }, "bridge bot")];
    it("reads the name being typed before the cursor", () => {
        expect(queryAt("Hi @sa and more", 6)).toEqual({ from: 3, query: "sa" });
        expect(queryAt("@", 1)).toEqual({ from: 0, query: "" });
        for (const [text, at] of [
            ["me@sa", 5],
            ["Hi @ sa", 7],
            ["Hi @sa\nx", 8],
            ["Hi", 2],
        ] as const) {
            expect(queryAt(text, at)).toBeUndefined();
        }
    });
    it("matches any word of a name, without accents, and never a bot", () => {
        const names = (q: string) => suggest(all, q, 5).map((p) => p.name);
        expect(names("sa")).toEqual(["Sam", "Sam Lee"]);
        expect(names("zoe m")).toEqual(["Zoë Marsh"]);
        expect(names("mar")).toEqual(["Zoë Marsh"]);
        expect(names("x")).toEqual([]);
        expect(suggest(all, "", 2)).toHaveLength(2);
    });
});
