/** @file The buttons beside the message box that add an emoji or a GIF, and send the person's location. */

import { Popover } from "@base-ui/react/popover";
import { Tabs } from "@base-ui/react/tabs";
import { MapPin, Smile } from "lucide-react";
import { useEffect, useState, type RefObject } from "react";
import { takesGifs, type Gif } from "../domain/gifs.ts";
import type { Chat, Spot } from "../domain/types.ts";
import { sendIn } from "./archiveOnReply.ts";
import { useSnapshot, useSource } from "./data.ts";
import { EmojiPicker } from "./Emoji.tsx";
import { mapOf } from "./format.ts";
import { GifPicker, PoweredByKlipy } from "./Gifs.tsx";
import { addGif, hasGifs } from "./klipy.ts";
import { Modal } from "./Modal.tsx";
import { wordsOf } from "./notice.ts";
import { PopoverPanel } from "./Panel.tsx";

/** The two things to pick from, on a tab each. */
function Pickers({ onEmoji, onGif }: { onEmoji: (emoji: string) => void; onGif: (gif: Gif) => void }) {
    const [part, setPart] = useState<"emoji" | "gifs">("emoji");
    const tab =
        "min-h-8 touch:min-h-10 rounded-lg border border-transparent px-2.5 text-sm hover:bg-hover aria-selected:border-accent aria-selected:bg-tint";
    return (
        <Tabs.Root value={part} onValueChange={setPart} className="w-76 phone:w-full">
            <div className="flex px-2 pt-2">
                <Tabs.List aria-label="Kind" className="flex gap-1">
                    <Tabs.Tab value="emoji" className={tab}>
                        Emoji
                    </Tabs.Tab>
                    <Tabs.Tab value="gifs" className={tab}>
                        GIFs
                    </Tabs.Tab>
                </Tabs.List>
                {part === "gifs" && <PoweredByKlipy />}
            </div>
            <Tabs.Panel value="emoji" tabIndex={-1}>
                <EmojiPicker verb="Add" onPick={onEmoji} />
            </Tabs.Panel>
            <Tabs.Panel value="gifs" tabIndex={-1}>
                <GifPicker onPick={onGif} />
            </Tabs.Panel>
        </Tabs.Root>
    );
}

/** Puts an emoji where the cursor is in the message box, or a GIF with the files that wait. */
export function EmojiButton({
    box,
    convo,
    chat,
}: {
    box: RefObject<HTMLTextAreaElement | null>;
    convo: string;
    /** Where a GIF would go. Undefined while there can be none. */
    chat: Chat | undefined;
}) {
    const [open, setOpen] = useState(false);
    const insert = (emoji: string) => {
        const el = box.current;
        if (el) {
            el.setRangeText(emoji, el.selectionStart, el.selectionEnd, "end");
            el.dispatchEvent(new Event("input", { bubbles: true }));
        }
        setOpen(false);
    };
    const gifs = hasGifs() && chat && takesGifs(chat.capabilities) ? chat : undefined;
    const name = gifs ? "Add an emoji or GIF" : "Add an emoji";
    return (
        <Popover.Root open={open} onOpenChange={setOpen}>
            <Popover.Trigger className="icon-btn" aria-label={name} title={name}>
                <Smile size={17} />
            </Popover.Trigger>
            <PopoverPanel
                label={gifs ? "Choose an emoji or GIF" : "Choose an emoji"}
                side="top"
                align="start"
                sideOffset={6}
                finalFocus={box}
            >
                {gifs ? (
                    <Pickers
                        onEmoji={insert}
                        onGif={(gif) => {
                            setOpen(false);
                            void addGif(convo, gif, gifs);
                        }}
                    />
                ) : (
                    <EmojiPicker verb="Add" onPick={insert} />
                )}
            </PopoverPanel>
        </Popover.Root>
    );
}

/** Where the browser says the person is. */
interface Found {
    spot: Spot;
    /** How far off it may be, in metres. */
    within: number;
}

/** Why there is no location, by the browser's number for the error. */
const WHY: Record<number, string> = {
    1: "Your browser didn't share your location. Allow it in its settings for this page, then try again.",
    3: "Finding your location took too long. Try again.",
};
/** Rounds degrees to about a metre. More digits would only pretend to be exact. */
const rounded = (degrees: number) => Number(degrees.toFixed(5));

/** Asks the browser where the person is. It asks for permission itself. */
const locate = (): Promise<Found> =>
    new Promise((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(
            ({ coords }) =>
                resolve({
                    spot: { lat: rounded(coords.latitude), long: rounded(coords.longitude) },
                    within: Math.max(1, Math.round(coords.accuracy)),
                }),
            (e) => reject(new Error(WHY[e.code] ?? "Your location couldn't be found.")),
            { enableHighAccuracy: true, timeout: 20_000 },
        );
    });

/** Puts a distance in words. */
const distance = (metres: number) => (metres < 1000 ? `${metres} m` : `${Math.round(metres / 1000)} km`);

/** The chat that a location goes to, and what to do once it is on its way. */
interface LocationProps {
    chat: Chat;
    place: string;
    onSent: (chat: Chat) => void;
}

/** The dialog that finds out where the person is, and shows it before anything is sent. */
function LocationDialog({ chat, place, onSent, onClose }: LocationProps & { onClose: () => void }) {
    const source = useSource();
    const [found, setFound] = useState<Found>();
    const [problem, setProblem] = useState<string>();
    const [tries, setTries] = useState(0);
    useEffect(() => {
        let on = true;
        locate().then(
            (f) => on && setFound(f),
            (e: unknown) => on && setProblem(wordsOf(e, "Your location couldn't be found.")),
        );
        return () => {
            on = false;
        };
    }, [tries]);
    const again = () => {
        setProblem(undefined);
        setTries((n) => n + 1);
    };
    const send = (spot: Spot) => {
        try {
            sendIn(source, chat.id, [{ text: "My location", spot }]);
            onSent(chat);
            onClose();
        } catch (e) {
            setProblem(wordsOf(e, "This couldn't be sent."));
        }
    };
    return (
        <Modal label="Send your location" onClose={onClose} className="my-auto w-[min(24rem,calc(100vw-2rem))]">
            <div className="space-y-3 p-5 text-sm">
                <h2 className="text-title font-semibold">Send your location</h2>
                <p className="text-soft">
                    To {chat.name} on {place}
                </p>
                <div role="status">
                    {found ? (
                        <p>
                            {found.spot.lat}, {found.spot.long}, to within {distance(found.within)}.{" "}
                            <a
                                href={mapOf(found.spot)}
                                target="_blank"
                                rel="noreferrer noopener"
                                className="text-accent underline underline-offset-2"
                            >
                                See it on a map
                            </a>
                        </p>
                    ) : (
                        !problem && <p>Finding where you are. Your browser may ask you first.</p>
                    )}
                </div>
                {problem && (
                    <p role="alert" className="text-danger">
                        {problem}
                    </p>
                )}
                <div className="dialog-buttons">
                    <button type="button" data-first className="btn" onClick={onClose}>
                        Cancel
                    </button>
                    {problem && !found && (
                        <button type="button" className="side-btn" onClick={again}>
                            Try again
                        </button>
                    )}
                    <button
                        type="button"
                        disabled={!found}
                        onClick={() => found && send(found.spot)}
                        className="btn btn-main"
                    >
                        Send location
                    </button>
                </div>
            </div>
        </Modal>
    );
}

/** The button that shares where the person is, after showing them what will be sent. */
export function LocationButton({ chat, place, onSent }: LocationProps) {
    // Kept from when it was opened, so that a new message can't send it elsewhere.
    const [open, setOpen] = useState<{ chat: Chat; place: string }>();
    const { changes } = useSnapshot();
    if (!open && (changes !== "on" || !chat.capabilities.location)) return null;
    return (
        <>
            <button
                type="button"
                className="icon-btn"
                aria-label="Send your location"
                title="Send your location"
                onClick={() => setOpen({ chat, place })}
            >
                <MapPin size={17} />
            </button>
            {open && <LocationDialog {...open} onSent={onSent} onClose={() => setOpen(undefined)} />}
        </>
    );
}
