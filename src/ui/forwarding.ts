/** @file Forwards a message, by putting a copy of it in the composer of another chat. */

import type { Conversation } from "../domain/inbox.ts";
import { toMarkers } from "../domain/rich.ts";
import type { Media, Message } from "../domain/types.ts";
import type { Source } from "../source/source.ts";
import { open } from "./actions.ts";
import { attach } from "./files.ts";
import { focusComposer, say, withReason } from "./notice.ts";
import { useUi, type Attached } from "./state.ts";
import { whileReading, keepFiles } from "./tray.ts";

/** Whether a message can go to another chat. One that disappears stays where its sender set it to. */
export const canForward = (m: Message): boolean =>
    !m.disappears && m.queuedId === undefined && (m.body.kind === "text" || "mime" in m.body);

/** The words of a message as they would be typed. Names in it tell nobody in the other chat. */
function wordsIn({ body }: Message): string {
    const caption = "mime" in body ? (body.caption ?? "") : "";
    const plain = body.kind === "text" ? body.text : caption;
    const rich = "rich" in body ? body.rich : undefined;
    return rich && useUi.getState().markers ? toMarkers(rich) : plain;
}

/** Gets the file of a message and makes it ready to send again, like one the person attached. */
async function fileFrom(source: Source, m: Message, media: Media): Promise<Attached> {
    const data = await source.load(m, "file");
    const file = await attach(new File([data], media.name, { type: media.mime }));
    const { seconds, levels, loops } = media;
    const kept = {
        ...(seconds === undefined ? {} : { seconds }),
        ...(levels ? { levels } : {}),
        ...(loops ? { loops } : {}),
    };
    // Only the message says that a sound was spoken into it, or that a picture is a sticker.
    const kind = media.kind === "voice" || media.kind === "sticker" ? media.kind : file.info.kind;
    const ready = { ...file, info: { ...file.info, ...kept, kind } };
    // The small picture has no see-through parts.
    if (kind === "sticker") delete ready.small;
    return ready;
}

/** Opens another chat with a copy of a message in its composer. Nothing is sent until the person presses Send. */
export async function forward(source: Source, m: Message, to: Conversation): Promise<void> {
    open(source, to);
    if (useUi.getState().edits[to.id]) say("The forwarded message is waiting here until you finish your edit.");
    const words = wordsIn(m);
    if (words) {
        useUi.setState((s) => {
            const before = s.drafts[to.id]?.trimEnd();
            return { drafts: { ...s.drafts, [to.id]: before ? `${before}\n${words}` : words } };
        });
    }
    requestAnimationFrame(() => focusComposer());
    if (!("mime" in m.body)) return;
    const media = m.body;
    try {
        keepFiles(to.id, [await whileReading(to.id, fileFrom(source, m, media))]);
    } catch (e) {
        say(withReason(`Couldn't forward ${media.name}.`, e));
    }
}
