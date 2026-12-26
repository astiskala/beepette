import { expect, it } from "vitest";
import { cutName } from "./format.ts";

it("keeps the end of a long file name, where the number and the type are", () => {
    expect(cutName("Moving inventory and room measurements 12.txt")).toEqual([
        "Moving inventory and room measure",
        "ments 12.txt",
    ]);
    expect(cutName("list.txt")).toEqual(["list.txt", ""]);
});

it("never cuts through an emoji made of several", () => {
    const family = "👨‍👩‍👧";
    const [start, end] = cutName(`${"a".repeat(20)}${family.repeat(12)}`);
    expect(end).toBe(family.repeat(12));
    expect(start).toBe("a".repeat(20));
});
