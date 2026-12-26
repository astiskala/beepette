import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Message } from "../domain/types.ts";
import { DemoSource } from "./demo.ts";

let demo: DemoSource;
let chatId: string;
const last = (): Message | undefined => demo.page(chatId).messages.at(-1);
const send = () => demo.send(chatId, { text: "On my way" });

beforeEach(() => {
    vi.useFakeTimers();
    demo = new DemoSource();
    chatId = demo.snapshot().chats.find((c) => c.capabilities.reactions)?.id ?? "";
    send();
});
afterEach(() => vi.useRealTimers());

it("moves a message on to delivered", () => {
    vi.advanceTimersByTime(600);
    expect(last()).toMatchObject({ delivery: "sent" });
    vi.advanceTimersByTime(1000);
    expect(last()).toMatchObject({ delivery: "delivered" });
});
it("keeps a reaction and a deletion that come before a message is delivered", async () => {
    vi.advanceTimersByTime(600);
    await demo.react(chatId, last()?.id ?? "", "👍", true);
    vi.advanceTimersByTime(1000);
    expect(last()).toMatchObject({ delivery: "delivered", reactions: [{ key: "👍", count: 1 }] });
    send();
    vi.advanceTimersByTime(600);
    await demo.remove(chatId, last()?.id ?? "");
    vi.advanceTimersByTime(1000);
    expect(last()?.body.kind).toBe("deleted");
});
