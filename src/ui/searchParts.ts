/** @file The parts of a search filter, and what they are called. */

import { File, Image, Link, Mic, Video, type LucideIcon } from "lucide-react";
import type { Kind } from "../domain/findable.ts";
import type { Conversation } from "../domain/inbox.ts";
import { startOf, type SearchFilter } from "../domain/searchFilter.ts";
import { accountName, type Inbox } from "./data.ts";
import { WHO } from "./filters.ts";

/** What a message can hold, in the order it is offered, with its name for one and for several. */
export const KINDS: { id: Kind; one: string; label: string; icon: LucideIcon }[] = [
    { id: "image", one: "Photo", label: "Photos", icon: Image },
    { id: "video", one: "Video", label: "Videos", icon: Video },
    { id: "file", one: "File", label: "Files", icon: File },
    { id: "voice", one: "Voice message", label: "Voice messages", icon: Mic },
    { id: "link", one: "Link", label: "Links", icon: Link },
];
const date = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });
/** A chosen day in words. */
const dayText = (day: string) => date.format(startOf(day));

/** The people in these chats, by name. */
export const namesIn = (scope: Conversation[]): string[] => [
    ...new Set(
        scope.flatMap((c) =>
            c.chats.flatMap((x) => x.participants.filter((p) => p.role === "person").map((p) => p.name)),
        ),
    ),
];

/** Without the parts that are off. */
export const only = (f: { [K in keyof SearchFilter]: SearchFilter[K] | undefined }): SearchFilter =>
    Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined && v !== ""));

/** What is narrowed at the moment, each with its name and the filter without it. */
export function partsOf(f: SearchFilter, { dir }: Inbox): { id: string; name: string; without: SearchFilter }[] {
    const { network, account, who, by, sender, kinds = [], from, to, bookmarked } = f;
    const part = (key: keyof SearchFilter, name: string | undefined) =>
        name ? [{ id: key, name, without: only({ ...f, [key]: undefined }) }] : [];
    const left = (k: Kind) => kinds.filter((x) => x !== k);
    return [
        ...part("bookmarked", bookmarked && "Bookmarked"),
        ...part("network", network && (dir.networks.get(network)?.name ?? "Unknown network")),
        ...part("account", account && accountName(account, dir)),
        ...part("who", who && WHO.find((x) => x.id === who)?.label),
        ...part("by", by && (by === "me" ? "Sent by me" : "Sent by others")),
        ...part("sender", sender?.trim() && `Sent by ${sender.trim()}`),
        ...KINDS.filter((k) => kinds.includes(k.id)).map((k) => ({
            id: k.id,
            name: k.label,
            without: only({ ...f, kinds: left(k.id).length ? left(k.id) : undefined }),
        })),
        ...part("from", from && `Since ${dayText(from)}`),
        ...part("to", to && `Until ${dayText(to)}`),
    ];
}
