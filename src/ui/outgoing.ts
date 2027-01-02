/** @file Turns what is in the composer into messages to send, and says beforehand what will arrive differently. */

import { omit } from "es-toolkit";
import type { Fit } from "../domain/allowed.ts";
import { parseMarkers } from "../domain/rich.ts";
import type { Chat, Message, Person, Rich, RichTag } from "../domain/types.ts";
import type { Draft } from "../source/source.ts";
import type { Attached } from "./state.ts";

/** Everything in the composer that is about to be sent, and the chat it goes to. */
export interface Ready {
    chat: Chat;
    text: string;
    reply: Message | undefined;
    /** The thread it goes to. */
    thread: Draft["thread"];
    edits: Message | undefined;
    files: { file: Attached; fit: Fit }[];
    people: Person[];
}

/**
 * The formatting to look for in what is written. Without markers only the mentions count, since the person picked
 * those.
 */
const allowed = (chat: Chat, markers: boolean): RichTag[] =>
    (chat.capabilities.formatting ?? []).filter((t) => markers || t === "mention");

/** How long a caption the first file can take on this network. Zero if it takes none. */
const takesCaption = (files: Ready["files"]) => {
    const fit = files[0]?.fit;
    return fit?.ok && fit.rule.caption ? (fit.rule.maxCaption ?? Infinity) : 0;
};
/** Whether the words can go along with the first file. */
const isCaption = (text: string, files: Ready["files"]) => !!text && text.length <= takesCaption(files);

/** One message per file. The words go with the first one, or after them where the network takes no captions. */
export function draftsFor({ chat, text, reply, thread, edits, files, people }: Ready, markers: boolean): Draft[] {
    const rich = parseMarkers(text, allowed(chat, markers), people);
    const words = { text, ...(rich ? { rich } : {}) };
    const captioned = isCaption(text, files);
    const drafts = files.flatMap(({ file, fit }, i): Draft[] =>
        fit.ok
            ? [
                  {
                      ...(i === 0 && captioned ? words : { text: "" }),
                      file: {
                          info: {
                              ...omit(file.info, ["loops"]),
                              kind: fit.kind,
                              ...(fit.loops ? { loops: true } : {}),
                          },
                          data: file.data,
                          ...(file.small && fit.kind === file.info.kind ? { small: file.small } : {}),
                      },
                  },
              ]
            : [],
    );
    if (text && !captioned) drafts.push({ ...words, ...(edits ? { edits } : {}) });
    if (drafts[0] && reply) drafts[0].replyTo = reply;
    return thread ? drafts.map((d) => ({ ...d, thread })) : drafts;
}

/** What the empty box invites to. */
export function invitation(files: Ready["files"], inThread = false): string {
    if (files.length) return takesCaption(files) ? "Add a caption" : "Write a message to go after the files";
    return inThread ? "Reply in thread" : "Write a message";
}

/** The formatting that markers can make. */
const MARKED: RichTag[] = ["b", "i", "s", "spoiler", "code", "pre", "quote", "ul", "ol", "a"];
/** Every kind of formatting that a text uses. */
const tagsIn = (rich: Rich[]): RichTag[] =>
    rich.flatMap((r) => (typeof r === "string" ? [] : [r.tag, ...tagsIn(r.children)]));

/** What will arrive differently from how it looks here, from the same rules that build the messages. */
export function hints(text: string, files: Ready["files"], chat: Chat, place: string, markers: boolean): string[] {
    const out: string[] = [];
    if (text && files.length && files.every((f) => f.fit.ok)) {
        if (!isCaption(text, files)) out.push("The words go as their own message, after the files.");
        else if (files.length > 1) out.push("The words go with the first file.");
    }
    const can = chat.capabilities.formatting ?? [];
    const used = markers ? tagsIn(parseMarkers(text, MARKED) ?? []).filter((t) => MARKED.includes(t)) : [];
    if (used.some((t) => !can.includes(t))) {
        out.push(
            MARKED.some((t) => can.includes(t))
                ? `${place} doesn't take some of this formatting, so its marks go as typed.`
                : `${place} doesn't take formatting, so the marks go as typed.`,
        );
    }
    return out;
}
