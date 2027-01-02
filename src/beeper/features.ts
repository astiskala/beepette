/** @file What can be done in a chat: as its bridge declares it, and as Matrix has it where there is no bridge. */

import type { Capabilities, FileRule, GroupRules, MediaKind, RichTag } from "../domain/types.ts";
import { num, obj, TIMER_TYPES, type Json } from "./formats.ts";

/** Beeper's name for each kind of formatting, with ours. */
const FORMATTING: Record<string, RichTag> = {
    bold: "b",
    italic: "i",
    strikethrough: "s",
    inline_code: "code",
    code_block: "pre",
    blockquote: "quote",
    inline_link: "a",
    unordered_list: "ul",
    ordered_list: "ol",
    user_link: "mention",
    spoiler: "spoiler",
};
/** Beeper's name for each kind of file, with ours. */
const FILES: [string, MediaKind | "gif"][] = [
    ["m.image", "image"],
    ["m.sticker", "sticker"],
    ["m.video", "video"],
    ["fi.mau.gif", "gif"],
    ["m.audio", "audio"],
    ["org.matrix.msc3245.voice", "voice"],
    ["m.file", "file"],
];

/** Takes every type of file, with a caption. */
const ANY_FILE: FileRule = { types: ["*/*"], caption: true };
/**
 * What works in a chat with no bridge. Matrix itself has all of this, and nothing in between could drop it. Timers and
 * changes to a group are left out, since only a bridge is known to carry out the first and to confirm the second.
 */
export const NATIVE: Capabilities = {
    reply: true,
    thread: true,
    react: true,
    edit: true,
    delete: true,
    files: {
        image: ANY_FILE,
        sticker: { types: ["image/*"], caption: false },
        video: ANY_FILE,
        gif: ANY_FILE,
        audio: ANY_FILE,
        voice: { types: ["audio/*"], caption: false },
        file: ANY_FILE,
    },
    formatting: Object.values(FORMATTING),
    polls: {},
    location: true,
};

/** Levels run from -2, rejected, to 2, full support. Only partial (1) and full support count as offered. */
const offered = (level: unknown) => (num(level) ?? 0) >= 1;
/** Reads a limit that only makes sense above zero. */
const atLeastOne = (v: unknown) => {
    const n = num(v);
    return n !== undefined && n > 0 ? n : undefined;
};

/** Reads what a network allows for one kind of file. Undefined if it takes no such file. */
function fileRule(raw: unknown): FileRule | undefined {
    const rule = obj(raw);
    const types = Object.entries(obj(rule.mime_types)).flatMap(([type, level]) => (offered(level) ? [type] : []));
    if (!types.length) return undefined;
    const [maxCaption, maxBytes, maxSeconds] = [rule.max_caption_length, rule.max_size, rule.max_duration].map(
        atLeastOne,
    );
    return {
        types,
        caption: offered(rule.caption),
        ...(maxCaption ? { maxCaption } : {}),
        ...(maxBytes ? { maxBytes } : {}),
        ...(maxSeconds ? { maxSeconds } : {}),
    };
}

/** Reads what a network allows for each kind of file it takes. */
const filesIn = (rules: Json) =>
    Object.fromEntries(
        FILES.flatMap(([type, kind]) => {
            const rule = fileRule(rules[type]);
            return rule ? [[kind, rule]] : [];
        }),
    );

/** Reads the limits on a new poll. */
function pollRules(features: Json): NonNullable<Capabilities["polls"]> {
    const [maxOptions, maxLength] = [features.poll_max_options, features.poll_option_max_length].map(atLeastOne);
    return {
        ...(maxOptions ? { maxOptions } : {}),
        ...(maxLength ? { maxLength } : {}),
        ...(offered(features.poll_duplicate_options) ? { repeats: true as const } : {}),
    };
}

/** `com.beeper.room_features`. Anything the bridge doesn't declare is not offered. */
export function capabilitiesFrom(features: Json): Capabilities {
    const files = filesIn(obj(features.file));
    const levels = obj(features.formatting);
    const formatting = Object.entries(FORMATTING).flatMap(([name, tag]) => (offered(levels[name]) ? [tag] : []));
    const reactions = Array.isArray(features.allowed_reactions)
        ? features.allowed_reactions.filter((r) => typeof r === "string")
        : [];
    const max = atLeastOne(features.max_text_length);
    const requests = obj(features.message_request);
    const button = offered(requests.accept_with_button);
    const timers = timersIn(obj(features.disappearing_timer));
    const group = groupRules(features);
    const editSeconds = atLeastOne(features.edit_max_age);
    const deleteSeconds = atLeastOne(features.delete_max_age);
    return {
        reply: offered(features.reply),
        ...(offered(features.thread) ? { thread: true as const } : {}),
        react: offered(features.reaction),
        edit: offered(features.edit),
        delete: offered(features.delete),
        ...(Object.keys(files).length ? { files } : {}),
        ...(formatting.length ? { formatting } : {}),
        ...(reactions.length ? { reactions } : {}),
        ...(offered(features.poll) ? { polls: pollRules(features) } : {}),
        ...(offered(features.location_message) ? { location: true } : {}),
        ...(max ? { maxTextLength: max } : {}),
        ...(editSeconds ? { editSeconds } : {}),
        ...(deleteSeconds ? { deleteSeconds } : {}),
        ...(button || offered(requests.accept_with_message) ? { requests: { button } } : {}),
        ...(timers ? { timers } : {}),
        ...(Object.keys(group).length ? { group } : {}),
        ...(features.delete_chat === true ? { deleteChat: true } : {}),
    };
}

/** `state` and `member_actions`: what the network lets people change about a group. */
function groupRules(features: Json): GroupRules {
    const [states, actions] = [obj(features.state), obj(features.member_actions)];
    const level = (type: string) => obj(states[type]).level;
    return {
        ...(offered(level("m.room.name")) ? { name: true } : {}),
        ...(offered(level("m.room.topic")) ? { about: true } : {}),
        ...(offered(actions.invite) ? { add: true } : {}),
        ...(offered(actions.kick) ? { remove: true } : {}),
    };
}

/** What a chat's timer can be set to. */
function timersIn(offer: Json): Capabilities["timers"] {
    const types = Array.isArray(offer.types) ? offer.types : [];
    const from = Object.entries(TIMER_TYPES).flatMap(([type, name]) => (types.includes(type) ? [name] : []));
    const listed = Array.isArray(offer.timers) ? offer.timers : undefined;
    const seconds = listed?.flatMap((ms) => (atLeastOne(ms) ? [Number(ms) / 1000] : []));
    return from.length ? { from, ...(seconds ? { seconds } : {}) } : undefined;
}
