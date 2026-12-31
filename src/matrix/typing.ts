import type { MatrixClient } from "matrix-js-sdk";
import { routeOf } from "../beeper/formats.ts";
import { allowing, type GuardState } from "./guard.ts";
import * as rooms from "./rooms.ts";

/** How long a notice lasts by itself, in milliseconds, so that one that can't be taken back doesn't stay. */
const LASTS = 10_000;
/** How often it is said again while the person goes on typing, in milliseconds. */
const AGAIN = 5_000;

/** Why nobody in a chat may be told, if there is a reason. Someone the person hasn't accepted yet isn't. */
function forbidden(client: MatrixClient, chatId: string): string | undefined {
    const room = client.getRoom(chatId);
    const records = room ? rooms.bridgesOf(room) : [];
    const told = room && routeOf(records).state === "clear" && !records[0]?.request;
    return told ? undefined : "Nobody to tell.";
}

/** Tells the others in a chat that the person is typing there. A notice that fails is let go. */
export class TypingNotices {
    private readonly since = new Map<string, number>();
    private last: Promise<unknown> = Promise.resolve();

    constructor(private readonly guard: GuardState) {}

    /** Says that the person is typing, or has stopped. Nothing is repeated sooner than needed. */
    say(client: MatrixClient | undefined, chatId: string, on: boolean): void {
        const now = Date.now();
        const said = this.since.get(chatId);
        if (!client || !this.guard.changes || (on && forbidden(client, chatId))) return;
        if (on ? said !== undefined && now - said < AGAIN : said === undefined) return;
        if (on) this.since.set(chatId, now);
        else this.since.delete(chatId);
        // In order, so that an older "typing" never lands after the end of it.
        this.last = this.last.then(() => this.send(client, chatId, on, now)).catch(() => undefined);
    }

    /** Sends one notice, unless it has waited so long that it is no longer true. */
    private async send(client: MatrixClient, chatId: string, on: boolean, asked: number): Promise<void> {
        if (on && Date.now() - asked >= AGAIN) return;
        const stop = () => (on ? forbidden(client, chatId) : undefined);
        await allowing(this.guard.typing, chatId, stop, () => client.sendTyping(chatId, on, LASTS));
    }
}
