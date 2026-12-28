/**
 * @file What stays in this browser after Beeper ends the session: only what the person wrote and hasn't sent. The rest
 * is deleted, because nobody is signed in any more who could be meant to read it.
 */

import type { Queued } from "../domain/outbox.ts";
import { partsOf } from "../domain/threads.ts";
import type { Drafts, Leftover, Unfinished } from "../source/source.ts";
import type { Vault } from "../storage/vault.ts";

/** Names the records that hold the files of unsent messages. */
export const FILE = "file:";
/** The record that holds the list. Once it is there, the session is over. */
const LEFT = "left";

/** What a message in the queue says, in plain text. */
function wordsOf({ text, poll, spot }: Queued): string {
    const place = spot && `${spot.lat}, ${spot.long}`;
    return [text, place, ...(poll?.options.map((o) => `- ${o.text}`) ?? [])].filter(Boolean).join("\n");
}

/** Reads the list, if the session has ended. */
export const leftIn = (vault: Vault): Promise<Leftover[] | undefined> => vault.get<Leftover[]>(LEFT);

/**
 * Writes down what the person hasn't sent, from the saved drafts and queue and from what only the page still holds. It
 * keeps the names of the chats, but nothing that others wrote.
 */
export async function setAside(
    vault: Vault,
    nameOf: (chatId: string) => string | undefined,
    unfinished: Unfinished[],
): Promise<Leftover[]> {
    const [drafts, queue] = await Promise.all([vault.get<Drafts>("drafts"), vault.get<Queued[]>("outbox")]);
    const chat = (id: string) => nameOf(partsOf(id)?.chatId ?? id) ?? "Unknown chat";
    const sent = (queue ?? []).map((q): Leftover => ({
        chat: chat(q.chatId),
        text: wordsOf(q),
        ...(q.file ? { file: { id: q.id, name: q.file.name, mime: q.file.mime } } : {}),
        ...(q.state === "sending" || q.state === "unknown" ? { maybeSent: true } : {}),
    }));
    const drafted = Object.entries(drafts ?? {}).map(([id, d]): Leftover => ({ chat: chat(id), text: d.text }));
    const open = await Promise.all(
        unfinished.map(async ({ chatId, text, file }): Promise<Leftover> => {
            if (!file) return { chat: chat(chatId), text };
            const id = crypto.randomUUID();
            await vault.putFile(FILE + id, file.data);
            return { chat: chat(chatId), text, file: { id, name: file.name, mime: file.data.type } };
        }),
    );
    const left = [...sent, ...drafted, ...open].filter((l) => l.file ?? l.text.trim());
    await vault.put({ [LEFT]: left });
    return left;
}

/** Deletes everything else. The encryption library's own database stays until the person signs in again. */
export const clearRest = (vault: Vault, left: Leftover[]): Promise<void> =>
    vault.keepOnly([LEFT, ...left.flatMap((l) => (l.file ? [FILE + l.file.id] : []))]);

/** Opens a file from the list. */
export async function leftFile(vault: Vault, { id, mime }: NonNullable<Leftover["file"]>): Promise<Blob> {
    const data = await vault.getFile(FILE + id);
    if (!data) throw new Error("This file is no longer here.");
    return new Blob([data], { type: mime });
}
