// @vitest-environment happy-dom
import { expect, it } from "vitest";
import type { Message } from "../domain/types.ts";
import { nextStep } from "./useJump.ts";

const day = { from: 100, to: 200 };
const at = (time: number): Message => ({
    id: String(time),
    chatId: "x",
    senderId: "s",
    senderName: "S",
    mine: false,
    at: time,
    body: { kind: "text", text: "" },
});
const page = { messages: [at(500)], hasOlder: true, loading: false, failed: false, blank: false };

it("loads until the day is there, and asks after a while whether to go on", () => {
    expect(nextStep(day, page, 0)).toBe("load");
    expect(nextStep(day, { ...page, loading: true }, 1)).toBe("wait");
    expect(nextStep(day, page, 49)).toBe("load");
    expect(nextStep(day, page, 50)).toBe("pause");
    expect(nextStep(day, { ...page, messages: [at(50), at(150)] }, 50)).toMatchObject({ fits: "day" });
});

it("tries again after a failure from before, but not after its own", () => {
    expect(nextStep(day, { ...page, failed: true }, 0)).toBe("load");
    expect(nextStep(day, { ...page, failed: true }, 1)).toBe("failed");
});

it("settles nothing while a chat of a merged one has shown no message", () => {
    const messages = [at(50), at(500)];
    expect(nextStep(day, { ...page, messages, blank: true }, 1)).toBe("load");
    expect(nextStep(day, { ...page, messages }, 1)).toMatchObject({ fits: "after" });
    expect(nextStep(day, { ...page, messages: [], hasOlder: false }, 1)).toBe("empty");
});
