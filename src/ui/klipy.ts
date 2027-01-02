/**
 * @file Asks KLIPY for GIFs. Nothing is asked until the person opens the GIF search. KLIPY requires that requests come
 * from the browser itself, and that its answers and addresses are used as they come.
 */

import { choiceFor, gifsFrom, type Gif, type GifPage } from "../domain/gifs.ts";
import type { Chat } from "../domain/types.ts";
import { attach } from "./files.ts";
import { focusComposer, say, withReason } from "./notice.ts";
import { keepFiles, whileReading } from "./tray.ts";
import { writingIn } from "./threads.ts";

declare const __KLIPY_KEY__: string;

/** Whether this copy of Beepette was built with a key for KLIPY. */
export const hasGifs = (): boolean => !!__KLIPY_KEY__;

/** How many GIFs to ask for at a time. */
const AT_ONCE = 24;

/** Gets something from KLIPY. It learns neither who asks nor from which page. */
async function get(url: string, signal?: AbortSignal): Promise<Response> {
    const answer = await globalThis.fetch(url, {
        credentials: "omit",
        referrerPolicy: "no-referrer",
        ...(signal ? { signal } : {}),
    });
    if (!answer.ok) throw new Error(answer.status === 429 ? "KLIPY is busy. Try again later." : "KLIPY didn't answer.");
    return answer;
}

/** One page of the GIFs for these words, or of those that are popular now. Pages count from 1. */
export async function findGifs(words: string, page: number, signal: AbortSignal): Promise<GifPage> {
    const ask = new URLSearchParams({
        page: String(page),
        per_page: String(AT_ONCE),
        content_filter: "medium",
        ...(words ? { q: words } : {}),
    });
    const list = words ? "search" : "trending";
    const answer = await get(`https://api.klipy.com/api/v1/${__KLIPY_KEY__}/gifs/${list}?${ask.toString()}`, signal);
    const found = gifsFrom(await answer.json());
    if (!found) throw new Error("KLIPY didn't answer.");
    return found;
}

/** Puts a GIF with the files that wait in a conversation, in the form that the chat's network takes. */
export async function addGif(convo: string, gif: Gif, chat: Chat): Promise<void> {
    const at = writingIn(convo);
    if (at) focusComposer(at);
    try {
        const choice = choiceFor(gif, chat.capabilities);
        if (!choice) throw new Error("It is too big for this network.");
        const { url, name, mime, loops } = choice;
        const load = async () => attach(new File([await (await get(url)).blob()], name, { type: mime }));
        const file = await whileReading(convo, load());
        keepFiles(convo, [loops ? { ...file, info: { ...file.info, loops } } : file]);
    } catch (e) {
        say(withReason("Couldn't add the GIF.", e));
    }
}
