/** @file The files that wait in the composer, and the sign that more are being added. */

import { FileText, X } from "lucide-react";
import { useRef } from "react";
import type { Fit } from "../domain/allowed.ts";
import { Waiting } from "./bits.tsx";
import { dropFile } from "./tray.ts";
import { cutName, fileSize } from "./format.ts";
import { Player } from "./MediaView.tsx";
import { type Attached, useUi } from "./state.ts";
import { useLate } from "./useLate.ts";
import { useStill } from "./useStill.ts";

/** A file's name, shortened in the middle so that its ending stays in view. */
const FileName = ({ name }: { name: string }) => {
    const [start, end] = cutName(name);
    return (
        <span dir="auto" title={name} className="flex max-w-52 font-medium whitespace-pre">
            <span className="truncate">{start}</span>
            {end && <span className="shrink-0">{end}</span>}
        </span>
    );
};

/** A GIF that came as a silent clip. */
const Loop = ({ url, still }: { url: string; still: boolean }) => (
    <video
        // A clip that already plays only stops if it starts anew.
        key={String(still)}
        src={url}
        aria-hidden
        muted
        loop
        playsInline
        autoPlay={!still}
        className="size-12 rounded object-cover"
    />
);

/** What an attached file looks like, as far as it can be shown that small. A voice message has its player instead. */
function Thumb({ file: { url, info } }: { file: Attached }) {
    const still = useStill();
    const waits = still && info.mime === "image/gif";
    if (!waits && (info.kind === "image" || info.kind === "sticker")) {
        return <img src={url} alt="" className="size-12 rounded object-cover" />;
    }
    if (info.loops) return <Loop url={url} still={still} />;
    return info.kind === "voice" ? null : <FileText size={22} className="mx-1 text-soft" />;
}

/** An attached file, and how it can go to the chat it waits for. */
interface Held {
    file: Attached;
    fit: Fit;
}

/** How many there are, and which of them need a look, since the list below may be scrolled past those. */
function Summary({ files, find }: { files: Held[]; find: (id: string) => void }) {
    const refused = files.filter(({ fit }) => !fit.ok && fit.reason);
    const placed = files.filter(({ file }) => file.mayNamePlace);
    const look = (some: Held[], text: string) =>
        some[0] && (
            <button
                type="button"
                className="rounded font-medium text-danger underline underline-offset-2"
                onClick={() => some[0] && find(some[0].file.id)}
            >
                {some.length} {text}
            </button>
        );
    return (
        <p className="flex flex-wrap gap-x-3 px-3 pt-1.5 text-xs text-soft">
            <span>{files.length} files</span>
            {look(refused, "can't be sent")}
            {look(placed, "may say where taken")}
        </p>
    );
}

/** The files that wait to be sent, each with a way to remove it. */
export function Tray({ convo, files }: { convo: string; files: Held[] }) {
    const list = useRef<HTMLUListElement>(null);
    const find = (id: string) =>
        list.current?.querySelector(`[data-file="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest" });
    return (
        <div className="border-b border-line">
            {files.length > 1 && <Summary files={files} find={find} />}
            {/* It scrolls by itself, so that where the message goes and Send stay on screen. */}
            <ul
                ref={list}
                aria-label="Attached files"
                className="flex max-h-[min(9rem,20dvh)] flex-wrap gap-2 overflow-y-auto p-2"
            >
                {files.map(({ file, fit }) => (
                    <li
                        data-file={file.id}
                        key={file.id}
                        className={`flex max-w-full items-center gap-2 rounded-lg border bg-page p-1.5 ${fit.ok ? "border-line" : "border-danger"}`}
                    >
                        <Thumb file={file} />
                        {file.info.kind === "voice" ? (
                            <Player url={file.url} media={file.info} />
                        ) : (
                            <span className="min-w-0 text-sm">
                                <FileName name={file.info.name} />
                                <span className="text-xs text-soft">
                                    {fileSize(file.info.bytes ?? 0)}
                                    {fit.ok &&
                                        fit.kind !== file.info.kind &&
                                        `, sent as a ${fit.kind === "image" ? "photo" : "file"}`}
                                </span>
                            </span>
                        )}
                        {file.mayNamePlace && (
                            <span className="max-w-52 text-xs text-danger">
                                This file may say where it was taken. Beepette couldn't remove that.
                            </span>
                        )}
                        {!fit.ok && fit.reason && <span className="max-w-52 text-xs text-danger">{fit.reason}</span>}
                        <button
                            type="button"
                            className="icon-btn size-6! touch:size-9! self-start"
                            aria-label={`Remove ${file.info.name}`}
                            title={`Remove ${file.info.name}`}
                            onClick={() => dropFile(convo, file)}
                        >
                            <X size={14} />
                        </button>
                    </li>
                ))}
            </ul>
        </div>
    );
}

/** Says that files are being made ready. Most take no time at all. */
export function ReadingFiles({ convo }: { convo: string }) {
    const late = useLate(useUi((s) => (s.reading[convo] ?? 0) > 0));
    return (
        <div role="status" className="text-sm text-soft">
            {late && (
                <p className="border-b border-line px-3 py-2">
                    <Waiting>Adding files</Waiting>
                </p>
            )}
        </div>
    );
}
