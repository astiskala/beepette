import { FileText, Image as ImageIcon, Link as LinkIcon, Play } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import type { Conversation } from "../domain/inbox.ts";
import { sharedIn } from "../domain/shared.ts";
import type { Media, Message } from "../domain/types.ts";
import { openAt } from "./actions.ts";
import { Label } from "./bits.tsx";
import { useTimeline } from "./data.ts";
import { useFile } from "./files.ts";
import { fileSize, listTime } from "./format.ts";
import { useUi } from "./state.ts";

/** Pictures of more bytes than this show only their outline here. The chat itself loads them. */
const BIGGEST = 3e6;

/** The file in a message, if it has one. */
const mediaOf = (m: Message): Media | undefined => ("mime" in m.body ? m.body : undefined);
/** The size of a message's file in words, if it is known. */
const sizeOf = (m: Message): string | undefined => {
    const bytes = mediaOf(m)?.bytes;
    return bytes === undefined ? undefined : fileSize(bytes);
};

/** A small picture of a shared photo or video. */
function Tile({ m, onOpen }: { m: Message; onOpen: () => void }) {
    const media = mediaOf(m);
    const video = media?.kind === "video";
    const { url } = useFile(m, media?.preview ? "preview" : "file", !video || !!media.preview, BIGGEST);
    return (
        <button
            type="button"
            aria-label={`${video ? "Show video" : "Open photo"} ${media?.name ?? ""}`}
            onClick={onOpen}
            className="relative grid aspect-square w-full place-items-center overflow-hidden rounded-md bg-hover text-soft"
        >
            {url ? <img src={url} alt="" className="size-full object-cover" /> : <ImageIcon size={18} />}
            {video && (
                <span className="absolute grid size-7 place-items-center rounded-full bg-page text-ink shadow">
                    <Play size={14} />
                </span>
            )}
        </button>
    );
}

/** A heading and the first few of a list, with a way to see the rest. */
function Group<T>({ title, few, list, className, children }: GroupProps<T>) {
    const [all, setAll] = useState(false);
    if (!list.length) return null;
    return (
        <div className="mt-3 first:mt-0">
            <h3 className="mb-1.5 font-medium">{title}</h3>
            <ul className={className}>{(all ? list : list.slice(0, few)).map(children)}</ul>
            {!all && list.length > few && (
                <button
                    type="button"
                    className="mt-1 rounded-md px-2 py-1 text-sm font-medium hover:bg-hover"
                    onClick={() => setAll(true)}
                >
                    Show all {list.length}
                </button>
            )}
        </div>
    );
}

/** A heading, a list, and how to show each thing in it. `few` is how many show at first. */
interface GroupProps<T> {
    title: string;
    few: number;
    list: T[];
    className: string;
    children: (item: T) => ReactNode;
}

const line = "flex w-full items-center gap-2.5 rounded-md px-1.5 py-1 text-left text-sm hover:bg-hover";

/** Photos, files and links from the messages this browser has loaded. */
export function Shared({ c, onAction }: { c: Conversation; onAction: (() => void) | undefined }) {
    const { messages, hasOlder, loading, loadOlder } = useTimeline(c);
    const { pictures, files, links } = useMemo(() => sharedIn(messages), [messages]);
    const show = (m: Message) => {
        onAction?.();
        openAt(c, m);
    };
    const view = (m: Message) => {
        onAction?.();
        if (m.body.kind === "image") useUi.setState({ viewing: m });
        else openAt(c, m);
    };
    const none = !pictures.length && !files.length && !links.length;
    return (
        <section aria-label="Shared here" className="border-b border-line px-4 py-3">
            <Group title="Photos and videos" few={6} list={pictures} className="grid grid-cols-3 gap-1">
                {(m) => (
                    <li key={m.id}>
                        <Tile m={m} onOpen={() => view(m)} />
                    </li>
                )}
            </Group>
            <Group title="Files" few={4} list={files} className="-mx-1.5">
                {(m) => (
                    <li key={m.id}>
                        <button type="button" className={line} onClick={() => show(m)}>
                            <FileText size={18} className="shrink-0 text-soft" />
                            <span className="min-w-0">
                                <span className="block truncate">{mediaOf(m)?.name}</span>
                                <span className="block text-xs text-soft">
                                    {[sizeOf(m), listTime(m.at)].filter(Boolean).join(", ")}
                                </span>
                            </span>
                        </button>
                    </li>
                )}
            </Group>
            <Group title="Links" few={4} list={links} className="-mx-1.5">
                {({ href }) => (
                    <li key={href}>
                        <a href={href} title={href} target="_blank" rel="noreferrer noopener" className={line}>
                            <LinkIcon size={16} className="shrink-0 text-soft" />
                            <span className="truncate">{href.replace(/^https?:\/\/(?:www\.)?/, "")}</span>
                        </a>
                    </li>
                )}
            </Group>
            {none && <p className="text-sm text-soft">No photos, files or links in the messages loaded so far.</p>}
            {hasOlder && (
                <button type="button" disabled={loading} className="side-btn mt-2" onClick={loadOlder}>
                    <Label busy={loading} now="Loading older messages">
                        Look in older messages
                    </Label>
                </button>
            )}
        </section>
    );
}
