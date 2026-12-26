import { Download, X, ZoomIn, ZoomOut } from "lucide-react";
import { useRef } from "react";
import type { Media, Message } from "../domain/types.ts";
import { useSource } from "./data.ts";
import { download, useFile } from "./files.ts";
import { Modal } from "./Modal.tsx";
import { useZoom } from "./useZoom.ts";
import { MOST } from "./zoom.ts";

/** One photo, as large as the window allows, which can be enlarged further. */
export function Viewer({ m, media, onClose }: { m: Message; media: Media; onClose: () => void }) {
    const source = useSource();
    const { url, error } = useFile(m, "file", true);
    const stage = useRef<HTMLDivElement>(null);
    const { zoom, drop, glides, closer, further, fit } = useZoom(stage, onClose);
    const { scale, x, y } = zoom;
    return (
        <Modal
            label={`Photo ${media.name}`}
            onClose={onClose}
            className="my-auto w-[96vw] max-w-[96vw] phone:m-0! phone:h-dvh phone:max-h-none phone:w-screen phone:max-w-none phone:rounded-none phone:border-0 phone:pt-[env(safe-area-inset-top)]"
        >
            <div className="flex items-center gap-2 border-b border-line py-1.5 pr-2 pl-4">
                <span className="min-w-0 flex-1 truncate text-sm">
                    <span className="font-medium">{m.senderName}</span> <span className="text-soft">{media.name}</span>
                </span>
                {url && (
                    <>
                        {/* Not disabled at the ends, which would take the focus away from someone using the keyboard. */}
                        <button
                            type="button"
                            className="icon-btn aria-disabled:opacity-40 phone:hidden"
                            aria-label="Zoom out"
                            aria-disabled={scale <= 1}
                            title="Zoom out (-)"
                            onClick={further}
                        >
                            <ZoomOut size={17} />
                        </button>
                        <button
                            type="button"
                            className="rounded-md px-1 py-1.5 text-xs text-soft tabular-nums hover:bg-hover hover:text-ink"
                            title="Show the whole photo (0)"
                            onClick={fit}
                        >
                            <span className="sr-only">Zoom </span>
                            {Math.round(scale * 100)}%
                        </button>
                        <button
                            type="button"
                            className="icon-btn aria-disabled:opacity-40 phone:hidden"
                            aria-label="Zoom in"
                            aria-disabled={scale >= MOST}
                            title="Zoom in (+)"
                            onClick={closer}
                        >
                            <ZoomIn size={17} />
                        </button>
                    </>
                )}
                <button
                    type="button"
                    className="icon-btn"
                    aria-label="Save photo"
                    title="Save"
                    onClick={() => download(source, m, media)}
                >
                    <Download size={17} />
                </button>
                <button type="button" className="icon-btn" aria-label="Close" title="Close" onClick={onClose}>
                    <X size={18} />
                </button>
            </div>
            <div
                ref={stage}
                className="grid h-[calc(92vh-3.5rem)] phone:h-[calc(100dvh-3.5rem-env(safe-area-inset-top))] touch-none grid-cols-1 grid-rows-1 place-items-center overflow-hidden select-none"
            >
                {url ? (
                    <img
                        src={url}
                        alt={media.caption ?? media.name}
                        draggable={false}
                        style={{ transform: `translate(${x}px, ${y + drop}px) scale(${scale})` }}
                        className={`max-h-full max-w-full object-contain ${scale > 1 ? "cursor-grab active:cursor-grabbing" : "cursor-zoom-in"} ${glides ? "motion-safe:transition-transform" : ""}`}
                    />
                ) : (
                    <span className="p-6 text-sm text-soft">{error ?? "Loading"}</span>
                )}
            </div>
        </Modal>
    );
}
