import { expect, it } from "vitest";
import { moved, rearranged } from "./pins.ts";

it("moves a pin to the place of another, either way", () => {
    expect(moved(["a", "b", "c", "d"], "a", 2)).toEqual(["b", "c", "a", "d"]);
    expect(moved(["a", "b", "c", "d"], "d", 0)).toEqual(["d", "a", "b", "c"]);
    expect(moved(["a", "b"], "a", 0)).toEqual(["a", "b"]);
});
it("keeps pins that aren't shown where they are", () => {
    expect(rearranged(["a", "hidden", "b", "c"], ["c", "a", "b"])).toEqual(["c", "hidden", "a", "b"]);
});
it("adds pins the list doesn't have, and names none twice", () => {
    expect(rearranged(["a", "a", "b"], ["new", "b", "a"])).toEqual(["new", "b", "a"]);
    expect(rearranged([], ["b", "a"])).toEqual(["b", "a"]);
});
