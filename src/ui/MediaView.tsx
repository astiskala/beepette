/**
 * @file Shows the files in messages: photos, stickers, videos, sounds and anything else. It decides when each one
 * loads.
 */

import { Download, FileText, Image as ImageIcon, Pause, Play, TriangleAlert } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import type { Media, Message } from "../domain/types.ts";
import { Spinner } from "./bits.tsx";
import { useDownload, useFile } from "./files.ts";
import { fileSize, minutes } from "./format.ts";
import { wantsLessMotion } from "./look.ts";
import { useUi } from "./state.ts";
import { useLate } from "./useLate.ts";
import { useSeen } from "./useSeen.ts";

/** The most room a picture takes in a chat, in pixels each way. */
const BIGGEST = 320;
/**
 * Files bigger than this many bytes wait for a click, so opening a chat never pulls in something huge. Many photos
 * don't say how big they are, so one that turns out bigger on the way is stopped there.
 */
const BY_ITSELF = 15e6;

/** With a small picture that looks as good, a photo of more bytes than this shows that instead, until it is opened. */
const HEAVY = 200e3;

/** The size of the space for a picture. It is known before the picture loads, so nothing jumps when it does. */
function boxOf({ width = 240, height = 180 }: Media) {
    const scale = Math.min(1, BIGGEST / width, BIGGEST / height);
    return { width: Math.max(48, width * scale), aspectRatio: `${width} / ${height}` };
}

/** Says why a file can't be shown, with a way to try again. */
const Problem = ({ text, retry }: { text: string; retry: () => void }) => (
    <span className="flex h-full flex-col items-center justify-center gap-1.5 p-2 text-center text-xs text-soft">
        <TriangleAlert size={16} className="text-danger" /> {text}
        <button type="button" onClick={retry} className="rounded-md border border-line px-2 py-0.5 hover:bg-hover">
            Try again
        </button>
    </span>
);

/**
 * Takes the place of a picture or video that couldn't load. It isn't kept to the size of the picture, which may be too
 * small to say anything in.
 */
const Failed = (props: { text: string; retry: () => void }) => (
    <span className="block w-60 max-w-full rounded-xl bg-[light-dark(#dfe5e9,#343c44)]">
        <Problem {...props} />
    </span>
);

/** The space for a picture or video, in its real shape before it has loaded. */
const Frame = ({ media, children }: { media: Media; children: ReactNode }) => (
    <span
        className="relative block max-w-full overflow-hidden rounded-xl bg-[light-dark(#dfe5e9,#343c44)] text-soft"
        style={boxOf(media)}
    >
        {children}
    </span>
);

/** Puts something in the middle of a frame. */
const Centre = ({ children }: { children: ReactNode }) => (
    <span className="absolute inset-0 grid place-items-center">{children}</span>
);

/** What stands in a frame until its picture is there: a sign of the kind it is, which turns if that takes longer. */
function PictureWait({ on }: { on: boolean }) {
    return useLate(on) ? <Spinner size={22} /> : <ImageIcon size={22} />;
}

/** The size of a file, for its label. A size that turned out wrong is not repeated. */
const sizeOf = ({ bytes }: Media, wrong: boolean) =>
    wrong || bytes === undefined ? ", size unknown" : `, ${fileSize(bytes)}`;

/** Whether a moving picture waits for a click, as the person or their device asked. */
const useStill = (): boolean => {
    const autoplay = useUi((s) => s.autoplay);
    const motion = useUi((s) => s.motion);
    return !autoplay || wantsLessMotion(motion);
};

/** Whether the person told their browser to use less data. Only Chrome says so, and the page's types don't know it. */
const savesData = (): boolean => (navigator as { connection?: { saveData?: boolean } }).connection?.saveData === true;

/** Whether files load by themselves. The person's own always do, or a photo would hide right after it was sent. */
const useAutoLoad = (m: Message): boolean => (useUi((s) => s.autoLoad) && !savesData()) || m.mine;

/** Whether a photo waits for a click, and whether its smaller picture will do for now. */
function useHold(m: Message, { mime, bytes = 0, preview, sharp }: Media, asked: boolean) {
    const auto = useAutoLoad(m);
    const still = useStill();
    const gif = mime === "image/gif";
    const paused = gif && still && !asked;
    const small = !!preview && !asked && (gif ? paused : bytes > (sharp ? HEAVY : 1e6));
    return { paused, small, wait: !asked && (!auto || (!small && (paused || bytes > BY_ITSELF))) };
}

/** A photo in a message. It loads once it comes into view, and opens larger. A GIF may wait until it is asked to play. */
export function Picture({ m, media }: { m: Message; media: Media }) {
    const box = useRef<HTMLButtonElement>(null);
    const seen = useSeen(box);
    const [asked, setAsked] = useState(false);
    const { paused, small, wait } = useHold(m, media, asked);
    const limit = asked ? undefined : BY_ITSELF;
    const { url: loaded, error, big, retry } = useFile(m, small ? "preview" : "file", seen && !wait, limit);
    // It may have loaded before the person turned that off.
    const url = wait ? undefined : loaded;
    const heavy = wait || big || paused;
    const [broken, setBroken] = useState(false);
    const open = () => useUi.setState({ viewing: m });
    if (error) {
        return (
            <div>
                <Failed text={error} retry={retry} />
                {small && (
                    <button type="button" onClick={open} className="mt-1 rounded-md px-2 py-1 text-sm hover:bg-hover">
                        Open full photo
                    </button>
                )}
            </div>
        );
    }
    if (broken) return <FileCard m={m} media={media} />;
    return (
        <button
            ref={box}
            type="button"
            aria-label={
                heavy ? `${paused ? "Play GIF" : "Load photo"}${sizeOf(media, big)}` : `Open photo ${media.name}`
            }
            onClick={() => (heavy ? setAsked(true) : open())}
            className="block max-w-full"
        >
            <Frame media={media}>
                {url ? (
                    <img
                        src={url}
                        alt={media.caption ?? media.name}
                        decoding="async"
                        onError={() => setBroken(true)}
                        className="size-full object-contain"
                    />
                ) : (
                    !paused && <Centre>{heavy ? <Download size={22} /> : <PictureWait on={seen} />}</Centre>
                )}
                {paused && (
                    <Centre>
                        <span className="flex items-center gap-1.5 rounded-full bg-page px-3 py-1.5 text-sm text-ink shadow">
                            <Play size={16} /> GIF
                        </span>
                    </Centre>
                )}
            </Frame>
        </button>
    );
}

/** A sticker in a message: a small picture without a frame, that doesn't open larger. */
export function Sticker({ m, media }: { m: Message; media: Media }) {
    const box = useRef<HTMLSpanElement>(null);
    const { url, error, big, retry } = useFile(m, "file", useSeen(box), BY_ITSELF);
    const [broken, setBroken] = useState(false);
    if (error) return <Failed text={error} retry={retry} />;
    if (broken || big) return <FileCard m={m} media={media} />;
    return (
        <span
            ref={box}
            className="block w-40 max-w-full"
            style={{ aspectRatio: media.width && media.height ? Math.max(1, media.width / media.height) : 1 }}
        >
            {url && (
                <img
                    src={url}
                    alt={`Sticker ${media.name}`}
                    onError={() => setBroken(true)}
                    className="size-full object-contain"
                />
            )}
        </span>
    );
}

/** A video in a message. It loads when the person plays it, though a short loop plays by itself once in view. */
export function Clip({ m, media }: { m: Message; media: Media }) {
    const box = useRef<HTMLSpanElement>(null);
    const seen = useSeen(box);
    const [asked, setAsked] = useState(false);
    const still = useStill();
    const auto = useAutoLoad(m);
    const itself = !!media.loops && !still && auto && (media.bytes ?? 0) < BY_ITSELF;
    const { url: loaded, error, retry } = useFile(m, "file", asked || (itself && seen), asked ? undefined : BY_ITSELF);
    const url = asked || itself ? loaded : undefined;
    const poster = useFile(m, "preview", !!media.preview && seen && !itself && auto, BY_ITSELF);
    const [broken, setBroken] = useState(false);
    if (broken) return <FileCard m={m} media={media} />;
    if (error) return <Failed text={error} retry={retry} />;
    return (
        <span ref={box} className="block max-w-full">
            <Frame media={media}>
                {url ? (
                    <video
                        src={url}
                        aria-label={media.caption ?? media.name}
                        controls={!itself}
                        autoPlay
                        loop={!!media.loops}
                        muted={!!media.loops}
                        playsInline
                        onError={() => setBroken(true)}
                        className="size-full"
                    />
                ) : (
                    <button
                        type="button"
                        aria-label={`Play video ${media.name}`}
                        onClick={() => setAsked(true)}
                        className="absolute inset-0"
                    >
                        {poster.url && <img src={poster.url} alt="" className="size-full object-contain" />}
                        <Centre>
                            <span className="flex items-center gap-1.5 rounded-full bg-page px-3 py-1.5 text-sm text-ink shadow">
                                {asked ? <Spinner size={16} /> : <Play size={16} />}
                                {asked
                                    ? "Loading"
                                    : [media.seconds && minutes(media.seconds), media.bytes && fileSize(media.bytes)]
                                          .filter(Boolean)
                                          .join(", ") || "Play"}
                            </span>
                        </Centre>
                    </button>
                )}
            </Frame>
        </span>
    );
}

/** The bars of a sound that came without its waveform. */
const FLAT = Array.from({ length: 40 }, () => 0.3);

/** The waveform of a sound. It is only a picture. The slider on top of it is what moves through the sound. */
function Bars({ levels, at }: { levels: number[]; at: number }) {
    const step = Math.max(1, levels.length / 40);
    const bars = Array.from({ length: Math.min(40, levels.length) }, (_, i) => levels[Math.floor(i * step)] ?? 0);
    return (
        <span aria-hidden className="flex h-6 items-center gap-0.5">
            {bars.map((l, i) => (
                <span
                    key={i}
                    className={`w-0.5 flex-1 rounded-full ${i / bars.length < at ? "bg-accent" : "bg-soft opacity-50"}`}
                    style={{ height: `${Math.max(12, l * 100)}%` }}
                />
            ))}
        </span>
    );
}

/** A sound in a message, which loads when the person plays it. */
export function Sound({ m, media }: { m: Message; media: Media }) {
    const [asked, setAsked] = useState(false);
    const { url, error, retry } = useFile(m, "file", asked);
    return error ? (
        <Problem text={error} retry={retry} />
    ) : (
        <Player url={url} media={media} loading={asked && !url} onStart={() => setAsked(true)} />
    );
}

/** The controls to play a sound, with its waveform if it has one. */
export function Player({
    url,
    media,
    loading = false,
    onStart,
}: {
    url: string | undefined;
    media: Media;
    loading?: boolean;
    onStart?: () => void;
}) {
    const audio = useRef<HTMLAudioElement>(null);
    const [wanted, setWanted] = useState(false);
    const [playing, setPlaying] = useState(false);
    const [at, setAt] = useState(0);
    const [length, setLength] = useState(media.seconds ?? 0);
    const [broken, setBroken] = useState(false);
    const what = media.kind === "voice" ? "voice message" : media.name;
    const time = loading ? "Loading" : minutes(at || length);
    const play = () => {
        onStart?.();
        setWanted(true);
        const el = audio.current;
        if (!url || !el) return;
        // Pausing before it starts isn't a failure.
        const failed = (e: unknown) => !(e instanceof DOMException && e.name === "AbortError") && setBroken(true);
        if (el.paused) void el.play().catch(failed);
        else el.pause();
    };
    return (
        <span className="flex w-60 max-w-full items-center gap-2.5 py-0.5">
            <button
                type="button"
                aria-label={`${playing ? "Pause" : "Play"} ${what}`}
                disabled={broken}
                onClick={play}
                className="grid size-8 shrink-0 place-items-center rounded-full bg-accent text-on-accent disabled:opacity-50"
            >
                {loading && <Spinner />}
                {!loading && (playing ? <Pause size={15} /> : <Play size={15} />)}
            </button>
            <span className="min-w-0 flex-1">
                {media.kind === "audio" && <span className="block truncate text-sm font-medium">{media.name}</span>}
                <span className="relative block rounded-sm outline-2 outline-offset-2 outline-transparent has-focus-visible:outline-accent">
                    <Bars levels={media.levels?.length ? media.levels : FLAT} at={length ? at / length : 0} />
                    <input
                        type="range"
                        aria-label={`Position in ${what}`}
                        aria-valuetext={`${minutes(at)} of ${minutes(length)}`}
                        min={0}
                        max={length || 1}
                        step={0.1}
                        value={at}
                        disabled={!url}
                        onChange={(e) => {
                            if (audio.current) audio.current.currentTime = Number(e.target.value);
                        }}
                        className="absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-default"
                    />
                </span>
                <span className="block text-xs text-soft">
                    {broken ? "This browser can't play it. Save it instead." : time}
                </span>
            </span>
            {url && (
                // eslint-disable-next-line jsx-a11y-x/media-has-caption -- voice messages come without a transcript
                <audio
                    ref={audio}
                    src={url}
                    autoPlay={wanted}
                    onPlay={() => setPlaying(true)}
                    onPause={() => setPlaying(false)}
                    onEnded={() => setAt(0)}
                    onTimeUpdate={(e) => setAt(e.currentTarget.currentTime)}
                    onLoadedMetadata={(e) =>
                        Number.isFinite(e.currentTarget.duration) && setLength(e.currentTarget.duration)
                    }
                    onError={() => setBroken(true)}
                />
            )}
        </span>
    );
}

/** A file in a message, with a way to save it. It never opens in the page. */
export function FileCard({ m, media }: { m: Message; media: Media }) {
    const { saving, save } = useDownload(m, media);
    return (
        <button
            type="button"
            aria-busy={saving}
            onClick={save}
            className="flex max-w-full items-center gap-2.5 rounded-lg text-left"
        >
            <FileText size={22} className="shrink-0 text-soft" />
            <span className="min-w-0">
                <span className="block truncate font-medium">
                    <span className="sr-only">Save </span>
                    {media.name}
                </span>
                <span className="flex items-center gap-1 text-xs text-soft">
                    {saving ? <Spinner size={12} /> : <Download size={12} />}{" "}
                    {media.bytes === undefined ? "Save" : fileSize(media.bytes)}
                </span>
            </span>
        </button>
    );
}
