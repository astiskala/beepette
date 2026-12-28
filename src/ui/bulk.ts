/** @file Changes several chats at once, by making to each the change that its own menu would. */

import { Archive, ArchiveRestore, ArrowDownToLine, Bell, BellOff, Mail, MailOpen, type LucideIcon } from "lucide-react";
import { isUnread, type Conversation } from "../domain/inbox.ts";
import { inShort } from "../domain/text.ts";
import type { Organise, Source } from "../source/source.ts";
import { apply, archiveParts, partsOf, type Part } from "./actions.ts";
import { say, withReason } from "./notice.ts";
import { stopPicking, usePicking } from "./picking.ts";
import { useUi } from "./state.ts";

/** How many chats are changed at the same time. Beeper has no request that changes several. */
const AT_ONCE = 4;

/** One chat to change, and what puts it back. */
interface Job {
    c: Conversation;
    parts: Part[];
    back: Part[];
}

/** The words for a change, around the chats it is made to: "Archived 3 chats". */
interface Words {
    doing: string;
    did: [before: string, after?: string];
    undoing?: true;
}

/** Something that can be done to the picked chats. */
export interface BulkAction {
    id: string;
    icon: LucideIcon;
    label: string;
    key?: string;
    run: () => void;
}

/** The name of a single chat, or how many there are. */
const nameAll = (jobs: Job[]): string => (jobs.length === 1 && jobs[0] ? jobs[0].c.name : `${jobs.length} chats`);

/**
 * Whether a change would also cover messages that weren't there when the person asked for it. The last chats of many
 * wait for their turn.
 */
function isLate(source: Source, seen: Map<string, number>, [id, what]: Part): boolean {
    if (!what.archived && what.markedUnread !== false) return false;
    const now = source.snapshot().chats.find((c) => c.id === id);
    return !!now && now.lastActivity > (seen.get(id) ?? Infinity);
}

/**
 * Changes the chats, a few at a time. Those that fail stay picked and are named, and trying again repeats only what is
 * missing.
 */
async function changeAll(source: Source, { doing, did, undoing }: Words, jobs: Job[]): Promise<void> {
    if (usePicking.getState().busy) return;
    const seen = new Map(source.snapshot().chats.map((c) => [c.id, c.lastActivity]));
    const failed: Job[] = [];
    let why: unknown;
    let done = 0;
    const progress = () => usePicking.setState({ busy: { doing, done, all: jobs.length } });
    const left = [...jobs];
    /** Takes one chat after another until none are left. */
    const work = async (): Promise<void> => {
        for (let job = left.shift(); job; job = left.shift()) {
            const { c, parts, back } = job;
            const result = parts.some((p) => isLate(source, seen, p))
                ? { failed: parts, why: new Error("Something new arrived there.") }
                : await apply(source, parts);
            if (result.failed.length) {
                failed.push({ c, parts: result.failed, back });
                why ??= result.why;
            }
            done++;
            progress();
        }
    };
    useUi.setState({ toast: undefined });
    progress();
    try {
        await Promise.all(Array.from({ length: AT_ONCE }, work));
    } finally {
        usePicking.setState({ busy: undefined });
    }
    const [before, after = ""] = did;
    const good = jobs.filter((j) => !failed.some((f) => f.c === j.c));
    const text = `${before} ${nameAll(good)}${after}`;
    if (!failed.length) {
        stopPicking();
        const undo = () =>
            void changeAll(
                source,
                { doing: "Undoing", did: ["Changed", " back"], undoing: true },
                jobs.map(({ c, parts, back }) => ({ c, parts: back, back: parts })),
            );
        say(text, undoing ? {} : { undo });
        return;
    }
    // Only if the person is still in the same list.
    if (usePicking.getState().ids) usePicking.setState({ ids: new Set(failed.map((f) => f.c.id)), from: undefined });
    const names = inShort(failed.map((f) => f.c.name));
    say(withReason(`${good.length ? `${text}, but couldn't` : "Couldn't"} finish with ${names}.`, why), {
        again: () => void changeAll(source, { doing, did, ...(undoing ? { undoing } : {}) }, failed),
    });
}

/** What can be done to the picked chats. Each action leaves out those that are that way already. */
export function bulkActions(source: Source, picked: Conversation[]): BulkAction[] {
    /** An action that turns something on where it is off, or off once it is on everywhere. */
    const flip = (
        isOn: (c: Conversation) => boolean,
        change: (on: boolean) => Organise,
        words: (on: boolean) => Words,
        jobOf = (c: Conversation, on: boolean): Omit<Job, "c"> => ({
            parts: partsOf(c, change(on)),
            back: partsOf(c, change(!on)),
        }),
    ) => {
        const on = !picked.length || picked.some((c) => !isOn(c));
        const run = () => {
            const jobs = picked.filter((c) => isOn(c) !== on).map((c) => ({ c, ...jobOf(c, on) }));
            if (jobs.length) void changeAll(source, words(on), jobs);
        };
        return { on, run };
    };
    const archive = flip(
        (c) => c.archived,
        (archived) => ({ archived }),
        (on) =>
            on
                ? { doing: "Archiving", did: ["Archived"] }
                : { doing: "Moving to the inbox", did: ["Moved", " to the inbox"] },
        archiveParts,
    );
    const read = flip(
        (c) => !isUnread(c),
        (on) => ({ markedUnread: !on }),
        (on) => ({ doing: "Marking", did: ["Marked", on ? " as read" : " as unread"] }),
    );
    const mute = flip(
        (c) => c.muted,
        (muted) => ({ muted }),
        (on) => (on ? { doing: "Muting", did: ["Muted"] } : { doing: "Unmuting", did: ["Unmuted"] }),
    );
    const low = flip(
        (c) => c.lowPriority,
        (lowPriority) => ({ lowPriority }),
        (on) => ({ doing: "Moving", did: on ? ["Moved", " to low priority"] : ["Removed", " from low priority"] }),
    );
    return [
        {
            id: "archive",
            icon: archive.on ? Archive : ArchiveRestore,
            label: archive.on ? "Archive" : "Move to inbox",
            key: "E",
            run: () => {
                // It would stay open without a place in the list, as when its own menu archives it.
                const { selected } = useUi.getState();
                if (archive.on && picked.some((c) => c.id === selected)) useUi.setState({ selected: undefined });
                archive.run();
            },
        },
        {
            id: "unread",
            icon: read.on ? MailOpen : Mail,
            label: read.on ? "Mark as read" : "Mark as unread",
            key: "U",
            run: read.run,
        },
        {
            id: "mute",
            icon: mute.on ? BellOff : Bell,
            label: mute.on ? "Mute" : "Unmute",
            key: "M",
            run: mute.run,
        },
        {
            id: "low",
            icon: ArrowDownToLine,
            label: low.on ? "Low priority" : "Not low priority",
            key: "L",
            run: low.run,
        },
    ];
}
