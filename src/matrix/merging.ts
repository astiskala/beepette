import type { MatrixClient } from "matrix-js-sdk";
import { mergeable } from "../domain/inbox.ts";
import type { Chat, Label, MergedChat } from "../domain/types.ts";
import { Unseen } from "../source/source.ts";
import type { GuardState } from "./guard.ts";
import * as merges from "./merges.ts";
import { untilSeen } from "./patience.ts";
import { allMerged, mergeLimitOf } from "./rooms.ts";
import { Blocked, refusal } from "./writer.ts";

/** What merging needs from the source. */
interface Host {
    /** Missing while this browser may not change anything. */
    client: () => MatrixClient | undefined;
    chat: (id: string) => Chat | undefined;
    merged: () => MergedChat[];
    labels: () => Label[];
    subscribe: (listener: () => void) => () => void;
    refresh: () => void;
}

/** Makes, changes and ends merged chats, after checking the rules they follow, and changes which chats a label has. */
export class Merging {
    private last: Promise<unknown> = Promise.resolve();

    constructor(
        private readonly guard: GuardState,
        private readonly host: Host,
    ) {}

    /** Merges chats into one, and returns its id once it shows. */
    merge(name: string, chatIds: string[]): Promise<string> {
        return this.run((client) => {
            const ids = [...new Set(chatIds)];
            const picture = ids.map((id) => this.host.chat(id)?.picture).find((x) => x);
            const records = merges.describe(client, name.trim(), ids, picture);
            for (const id of ids) this.checkMergeable(id);
            return this.make(client, records, ids);
        });
    }

    /** Adds a chat to a merged one or takes it out. Returns a way to undo that. */
    regroup(mergedId: string, chatId: string, inside: boolean): Promise<() => Promise<void>> {
        const is = (there: boolean) => () => this.members(mergedId)?.includes(chatId) === there;
        return this.run(async (client) => {
            if (inside) {
                this.checkMergeable(chatId);
                checkFree(client, [chatId], mergedId);
            }
            const undo = await merges.setMember(client, this.guard, mergedId, chatId, inside);
            await this.shown(is(inside));
            return () =>
                this.run(async () => {
                    if (!inside) checkFree(client, [chatId], mergedId);
                    await undo();
                    await this.shown(is(!inside));
                });
        });
    }

    /** Puts a chat, which may be a merged one, under a label or takes it out. */
    label(labelId: string, chatId: string, on: boolean): Promise<void> {
        return this.run(async (client) => {
            await merges.setLabel(client, this.guard, labelId, chatId, on);
            await this.shown(
                () =>
                    this.host
                        .labels()
                        .find((l) => l.id === labelId)
                        ?.chatIds.includes(chatId) === on,
            );
        });
    }

    /** Splits a merged chat. Returns a way to make it again as it was, pin included. */
    split(mergedId: string): Promise<() => Promise<string>> {
        return this.run(async (client) => {
            const pin = client.getRoom(mergedId)?.tags["m.favourite"];
            const records = await merges.end(client, this.guard, mergedId);
            this.host.refresh();
            await this.shown(() => !this.members(mergedId));
            const chatIds = records.filter((r) => r.type === "m.space.child").map((r) => r.key);
            return () =>
                this.run(async () => {
                    const id = await this.make(client, records, chatIds);
                    // The merged chat is back even if its pin isn't.
                    if (pin) await this.pin(client, id, pin, chatIds).catch(() => undefined);
                    return id;
                });
        });
    }

    /** Makes a merged chat, after checking the plan's limit and that no chat is in another one. */
    private async make(client: MatrixClient, records: merges.NewRecord[], chatIds: string[]): Promise<string> {
        checkFree(client, chatIds);
        const limit = mergeLimitOf(client);
        if (allMerged(client).length >= limit) {
            throw new Blocked(`Your Beeper plan allows ${limit === 1 ? "one merged chat" : `${limit} merged chats`}.`);
        }
        const id = await merges.create(client, this.guard, records);
        await this.shown(() => this.members(id) !== undefined);
        return id;
    }

    /** Pins a merged chat again, and waits until that shows, because its place can only be kept from then on. */
    private async pin(client: MatrixClient, id: string, pin: { order?: number }, chatIds: string[]): Promise<void> {
        await client.setRoomTag(id, "m.favourite", pin);
        await this.shown(
            () =>
                client.getRoom(id)?.tags["m.favourite"] !== undefined &&
                chatIds.some((x) => this.host.chat(x)?.pinOrder !== undefined),
        );
    }

    /** The chats in a merged one. Undefined if there is no such merged chat. */
    private members(id: string): string[] | undefined {
        return this.host.merged().find((m) => m.id === id)?.chatIds;
    }

    /** Throws if a chat can't be part of a merged one. */
    private checkMergeable(id: string): void {
        const chat = this.host.chat(id);
        if (!chat || !mergeable(chat)) throw new Blocked(`${chat?.name ?? "One of these chats"} can't be merged.`);
    }

    /** One change at a time, because each checks which chats are already merged. */
    private run<T>(change: (client: MatrixClient) => T | Promise<T>): Promise<T> {
        const result = this.last.then(() => this.runNow(change));
        this.last = result.catch(() => undefined);
        return result;
    }

    /** Makes one change, provided this browser may write. */
    private async runNow<T>(change: (client: MatrixClient) => T | Promise<T>): Promise<T> {
        const client = this.host.client();
        if (!client) throw new Error("Verify this browser to change chats.");
        try {
            return await change(client);
        } catch (e) {
            throw e instanceof Unseen ? e : new Error(refusal(e));
        }
    }

    /** Waits until a change shows in the list. */
    private shown(seen: () => boolean): Promise<void> {
        return untilSeen((l) => this.host.subscribe(l), seen);
    }
}

/**
 * Throws if one of these chats is in a merged chat already. A chat belongs to one at most, including any the plan keeps
 * out of sight.
 */
function checkFree(client: MatrixClient, chatIds: string[], except?: string): void {
    for (const m of allMerged(client)) {
        if (m.id !== except && m.chatIds.some((id) => chatIds.includes(id))) {
            throw new Blocked("One of these chats is already in a merged chat.");
        }
    }
}
