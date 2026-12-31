/** @file Small pictures that many parts of the page use: faces, the badges of networks and labels, and the sign to wait. */

import { LoaderCircle, Tag } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { membersShown, type Conversation } from "../domain/inbox.ts";
import { firstLetter, hueOf } from "../domain/text.ts";
import type { Label, Network } from "../domain/types.ts";
import { useInbox } from "./data.ts";
import { usePicture } from "./pictures.ts";
import { protocolLogo } from "./protocol-logos.ts";

/**
 * Turns for as long as something is on its way. It is only a picture, so words beside it or on its button say what that
 * is.
 */
export const Spinner = ({ size = 15 }: { size?: number }) => (
    <LoaderCircle aria-hidden size={size} className="shrink-0 animate-spin" />
);

/**
 * What a button says, and what it says while it is busy: other words if it has any, and always the sign to wait. It is
 * as wide as the longer of the two from the start, so that nothing beside it moves.
 */
export function Label({ busy, now, children }: { busy: boolean; now?: string; children: ReactNode }) {
    // Without other words these remain the name of the button.
    const hidden = now ? "invisible" : "opacity-0";
    return (
        <span className="grid place-items-center *:col-start-1 *:row-start-1">
            <span className={busy ? hidden : ""}>{children}</span>
            <span className={`flex items-center gap-2 ${busy ? "" : "invisible"}`}>
                {busy ? <Spinner /> : <span className="size-[15px]" />}
                {now}
            </span>
        </span>
    );
}

/** Words about something that is on its way. */
export const Waiting = ({ children }: { children: ReactNode }) => (
    <span className="inline-flex items-center gap-1.5">
        <Spinner size={13} />
        <span>{children}</span>
    </span>
);

/** Passes the hue of a colour on to the styles. */
const hue = (h: number) => ({ "--h": h }) as CSSProperties;

/**
 * The logo of a network, or its short name on its colour if there is no logo. Without a network it shows a question
 * mark.
 */
export function NetworkBadge({
    network,
    size = 16,
    className = "",
}: {
    network: Network | undefined;
    size?: number;
    className?: string;
}) {
    const logo = protocolLogo(network?.name);
    return (
        <span
            aria-hidden
            data-short={logo ? undefined : (network?.short ?? "?")}
            className={`grid shrink-0 place-items-center rounded-[28%] font-bold leading-none ${logo ? "bg-white" : "net"} ${className}`}
            style={{ ...hue(network?.hue ?? 0), width: size, height: size, fontSize: Math.max(8, size * 0.5) }}
        >
            {logo && <img src={logo} alt="" className="size-[75%] object-contain" />}
        </span>
    );
}

/** Beeper's label colours, as hues in the same order. */
const LABEL_HUES = [285, 300, 330, 10, 25, 45, 95, 125, 145, 180, 235, 265];

/** A tag in the colour of a label. */
export function LabelBadge({ label, size }: { label: Label; size: number }) {
    return (
        <span
            aria-hidden
            className="net grid shrink-0 place-items-center rounded-[28%]"
            style={{ ...hue(LABEL_HUES[label.colour ?? -1] ?? hueOf(label.name)), width: size, height: size }}
        >
            <Tag size={size * 0.58} />
        </span>
    );
}

/** The first letters of a name's first two words, for people without a picture. */
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(firstLetter).join("");

/** Whose face to show, and how large in pixels. */
interface FaceProps {
    name: string;
    picture?: string | undefined;
    size: number;
    square?: boolean;
}

/**
 * The picture of a person or a chat, or its initials. It takes no clicks itself: a browser drops a click when what was
 * pressed is gone, as the initials are once a picture loads.
 */
export function Face({ name, picture, size, square = false }: FaceProps) {
    const url = usePicture(picture);
    const shape = square ? "rounded-[30%]" : "rounded-full";
    if (url) {
        return (
            <img
                src={url}
                alt=""
                draggable={false}
                className={`pointer-events-none shrink-0 object-cover ${shape}`}
                style={{ width: size, height: size }}
            />
        );
    }
    return (
        <span
            aria-hidden
            className={`face pointer-events-none grid shrink-0 place-items-center font-semibold ${shape}`}
            style={{ ...hue(hueOf(name)), width: size, height: size, fontSize: size * 0.36 }}
        >
            {initials(name)}
        </span>
    );
}

/** A conversation's picture, with the network it is on. A merged one shows two. */
export function ConversationFace({ c, size }: { c: Conversation; size: number }) {
    const { dir } = useInbox();
    const [front, back] = membersShown(c);
    const badge = Math.round(size * 0.42);
    const nets = c.networkIds.length ? c.networkIds.slice(0, 2) : [""];
    return (
        <span className="relative shrink-0">
            {front && back ? (
                <span className="relative block" style={{ width: size, height: size }}>
                    <span className="absolute top-0 right-0">
                        <Face {...back} size={size * 0.64} />
                    </span>
                    <span className="absolute bottom-0 left-0 rounded-full ring-2 ring-panel">
                        <Face {...front} size={size * 0.64} />
                    </span>
                </span>
            ) : (
                <Face name={c.name} picture={c.picture} size={size} square={c.group} />
            )}
            <span className="absolute -right-1.5 -bottom-1 flex">
                {nets.map((n) => (
                    <NetworkBadge key={n} network={dir.networks.get(n)} size={badge} className="ring-2 ring-panel" />
                ))}
            </span>
        </span>
    );
}
