import { describe, expect, it } from "vitest";
import { choose, pollProblem } from "./polls.ts";
import type { Poll } from "./types.ts";

const poll = (most: number, ...mine: string[]): Poll => ({
    kind: "poll",
    question: "Which day?",
    options: ["a", "b", "c"].map((id) => ({ id, text: id, count: 0, mine: mine.includes(id) })),
    most,
    voters: 0,
});

describe("voting", () => {
    it("moves the one vote, or takes it back", () => {
        expect([choose(poll(1), "a"), choose(poll(1, "a"), "b"), choose(poll(1, "a"), "a")]).toEqual([
            ["a"],
            ["b"],
            [],
        ]);
    });
    it("adds to the others where several are allowed", () => {
        expect([choose(poll(3, "a"), "b"), choose(poll(3, "a", "b"), "a")]).toEqual([["a", "b"], ["b"]]);
    });
});

describe("a new poll", () => {
    const problem = (options: string[], rules = {}, question = "Which day?") => pollProblem(question, options, rules);
    it("needs a question and two different options", () => {
        expect(problem(["a", "b"], {}, "")).toMatch(/question/);
        expect(problem(["a"])).toMatch(/two options/);
        expect(problem(["a", "a"])).toMatch(/same/);
        expect([problem(["a", "b"]), problem(["a", "a"], { repeats: true })]).toEqual([undefined, undefined]);
    });
    it("keeps to what the network takes", () => {
        expect(problem(["a", "b", "c"], { maxOptions: 2 })).toMatch(/up to 2 options/);
        expect(problem(["a", "long"], { maxLength: 3 })).toMatch(/up to 3 characters/);
    });
});
