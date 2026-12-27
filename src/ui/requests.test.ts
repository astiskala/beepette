import { describe, expect, it } from "vitest";
import { answering, elsewhere } from "./requests.ts";

describe("what a message request says", () => {
    it("promises only what the network says about answering", () => {
        expect(answering({ requests: { button: true } }, false)).toContain("Replying does that, reacting can too");
        expect(answering({ requests: { button: false } }, true)).toContain("the group may be told");
        expect(answering({}, false)).toContain("Replying or reacting may do that");
    });
    it("sends the person elsewhere to block or report, naming the network only when it is known", () => {
        expect(elsewhere("Signal")).toContain("in Signal's own app");
        expect(elsewhere(undefined)).toMatch(/Look for that in Beeper\.$/);
    });
});
