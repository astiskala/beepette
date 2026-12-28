/** @file The files that wait in the composer until they are sent. */

import { attach } from "./files.ts";
import { omit, useUi, type Attached } from "./state.ts";
import { focusComposer, say } from "./notice.ts";
import { writingIn } from "./threads.ts";

/** Keeps a conversation from sending while a file for it is still being read. */
export async function whileReading<T>(convo: string, work: Promise<T>): Promise<T> {
    const count = (by: number) =>
        useUi.setState((s) => ({ reading: { ...s.reading, [convo]: (s.reading[convo] ?? 0) + by } }));
    count(1);
    try {
        return await work;
    } finally {
        count(-1);
    }
}

/** Holds files for this conversation until the person sends or removes them. */
export async function addFiles(convo: string, files: File[]): Promise<void> {
    // The person may have gone on to a different chat.
    const at = writingIn(convo);
    if (at) focusComposer(at);
    const results = await whileReading(convo, Promise.allSettled(files.map(attach)));
    keepFiles(
        convo,
        results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : [])),
    );
    if (results.some((r) => r.status === "rejected")) say("A file couldn't be read. Folders can't be attached.");
}

/** Adds files to those that wait in a conversation. */
export const keepFiles = (convo: string, files: Attached[]): void =>
    useUi.setState((s) => ({ attached: { ...s.attached, [convo]: [...(s.attached[convo] ?? []), ...files] } }));

/** Takes a file out of those that wait, and frees its memory. */
export function dropFile(convo: string, file: Attached): void {
    URL.revokeObjectURL(file.url);
    useUi.setState((s) => {
        const left = s.attached[convo]?.filter((f) => f.id !== file.id) ?? [];
        return { attached: left.length ? { ...s.attached, [convo]: left } : omit(s.attached, convo) };
    });
}
