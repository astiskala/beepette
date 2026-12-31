/**
 * @file Changes to a chat and its messages that go out at once, rather than through the outbox: reactions, votes,
 * deletions, settings and group changes.
 */

import type { MatrixClient, Room } from "matrix-js-sdk";
import type { Chat, ChatTimer } from "../domain/types.ts";
import { Unseen, type GroupChange, type Organise } from "../source/source.ts";
import { acceptRequest, addReaction, setTimer, type At } from "./chatSettings.ts";
import { deleteChat, editGroup, setMember } from "./groups.ts";
import type { GuardState } from "./guard.ts";
import { myReaction } from "./messages.ts";
import type { Overlays } from "./overlays.ts";
import * as policy from "./policy.ts";
import { startChat } from "./starting.ts";
import * as writer from "./writer.ts";

/** How long a change stays on screen without the server's echo before the server's version shows again. */
const TRUST = 15_000;
/** Shown when the person tries to change something before this browser is verified. */
export const UNVERIFIED = "Verify this browser to change chats.";

/** What the changes need from the source. */
interface Host {
    /** Only while this browser may write. */
    client(): MatrixClient | undefined;
    /** The chat as it is shown now. */
    chat(chatId: string): Chat | undefined;
    chats: () => Chat[];
    /** The last event the screen was given. */
    newest(chatId: string): writer.NewestEvent | undefined;
    /** The id of the newest message known now. A newer one can end a change that is held on screen. */
    latestId(chatId: string): string | undefined;
    /** Calls back after every change to what is shown. Returns a way to stop. */
    subscribe(listener: () => void): () => void;
    /** Works the chat out again. */
    touch(chatId: string): void;
}

/** Writes the changes, and keeps the screen in step with them. */
export class ChatChanges {
    private readonly changing = new Map<string, Promise<void>>();

    constructor(
        private readonly guard: GuardState,
        private readonly overlays: Overlays,
        private readonly host: Host,
    ) {}

    /** Adds the person's reaction to a message, or takes it back. */
    async react(chatId: string, messageId: string, key: string, on: boolean): Promise<void> {
        await this.write(chatId, async (client, room) => {
            const mine = myReaction(room, messageId, client.getSafeUserId(), key);
            const stop = () => policy.forbidsReaction(room, this.host.chat(chatId), messageId, key, on);
            // Already as asked, perhaps from another device.
            if (on === !!mine) return;
            if (mine) await writer.redact(client, this.guard, chatId, mine.getId() ?? "", stop);
            else await addReaction(this.at(client, room), messageId, key, stop);
        });
    }

    /** Sends the person's vote in a poll. */
    async vote(chatId: string, messageId: string, answers: string[]): Promise<void> {
        await this.write(chatId, (client, room) =>
            writer.vote(client, this.guard, chatId, messageId, answers, () =>
                policy.forbidsVote(room, this.host.chat(chatId), messageId, answers),
            ),
        );
    }

    /** Accepts a message request. */
    accept(chatId: string): Promise<void> {
        return this.write(chatId, (client, room) => acceptRequest(this.at(client, room)));
    }

    /** Sets when new messages disappear, or stops that. */
    setTimer(chatId: string, timer: ChatTimer | undefined): Promise<void> {
        return this.write(chatId, (client, room) => setTimer(this.at(client, room), timer));
    }

    /** Changes a group's name or description. */
    editGroup(chatId: string, change: GroupChange): Promise<void> {
        return this.write(chatId, (client, room) => editGroup(this.at(client, room), change));
    }

    /** Adds someone to a group or takes them out. */
    setMember(chatId: string, personId: string, inside: boolean): Promise<void> {
        return this.write(chatId, (client, room) => setMember(this.at(client, room), personId, inside));
    }

    /** Deletes a chat for the person only. */
    deleteChat(chatId: string): Promise<void> {
        return this.write(chatId, (client, room) => deleteChat(this.at(client, room)));
    }

    /** Opens a chat with one member of a group, and makes it if there is none yet. */
    startChat(chatId: string, personId: string): Promise<string> {
        const { chats } = this.host;
        return this.write(chatId, (client, room) => startChat({ ...this.at(client, room), chats }, personId));
    }

    /** What a change to a chat's settings needs to know and to reach. */
    private readonly at = (client: MatrixClient, room: Room): At => ({
        client,
        room,
        guard: this.guard,
        known: this.host.chat(room.roomId),
        subscribe: (l) => this.host.subscribe(l),
    });

    /** Deletes one of the person's own messages for everyone. */
    async remove(chatId: string, messageId: string): Promise<void> {
        const client = this.host.client();
        const event = client?.getRoom(chatId)?.findEventById(messageId);
        if (client && event?.getSender() !== client.getSafeUserId()) {
            throw new Error("You can only delete your own messages.");
        }
        await this.write(chatId, (c, room) =>
            writer.redact(c, this.guard, chatId, messageId, () =>
                policy.forbids(room, this.host.chat(chatId), messageId, "remove"),
            ),
        );
    }

    /** Runs a small change to one chat's messages, and puts any failure into words. */
    private async write<T>(chatId: string, run: (client: MatrixClient, room: Room) => Promise<T>): Promise<T> {
        const client = this.host.client();
        const room = client?.getRoom(chatId);
        if (!client || !room) throw new Error(UNVERIFIED);
        try {
            return await run(client, room);
        } catch (e) {
            throw e instanceof Unseen ? e : new Error(writer.refusal(e));
        } finally {
            this.host.touch(chatId);
        }
    }

    /**
     * Changes a chat's settings in the person's account. Shows at once, and is written after earlier changes to the
     * same chat.
     */
    organise(chatId: string, change: Organise): Promise<void> {
        const client = this.host.client();
        if (!client) return Promise.reject(new Error(UNVERIFIED));
        const end = this.overlays.add(chatId, change, this.host.latestId(chatId));
        const drop = () => end() && this.host.touch(chatId);
        this.host.touch(chatId);
        // What the screen was given, so that reading and archiving never cover what has arrived since.
        const newest = this.host.newest(chatId);
        const run = (this.changing.get(chatId) ?? Promise.resolve())
            .catch(() => undefined)
            .then(() => writer.organise(client, chatId, change, newest))
            .then(
                () => void setTimeout(drop, TRUST),
                (e: unknown) => {
                    drop();
                    throw new Error(writer.refusal(e));
                },
            );
        this.changing.set(chatId, run);
        return run;
    }
}
