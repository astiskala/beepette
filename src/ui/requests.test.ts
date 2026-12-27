import { describe, expect, it } from "vitest";
import { answering, elsewhere } from "./requests.ts";

describe("what a message request says", () => {
    it("promises only what the network says about answering", () => {
        expect(answering({ requests: { button: true } })).toMatch(/^Replying accepts it/);
        expect(answering({})).toMatch(/^Replying or reacting may accept it/);
    });
    it("sends the person elsewhere to block or report, naming the network only when it is known", () => {
        expect(elsewhere("Signal")).toBe("To block or report, use Beeper or Signal.");
        expect(elsewhere(undefined)).toBe("To block or report, use Beeper.");
    });
});
