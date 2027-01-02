/** @file Invented people and messages, and what the demo makes chats from. Nothing here comes from a real account. */

import { hueOf } from "../domain/text.ts";
import type {
    Account,
    Capabilities,
    FileRule,
    Message,
    Network,
    Participant,
    Rich,
    Label,
    Reminder,
} from "../domain/types.ts";

/** The networks of the demo. */
export const NETWORKS: Network[] = [
    { id: "whatsapp", name: "WhatsApp", short: "Wa", hue: 150 },
    { id: "signal", name: "Signal", short: "Si", hue: 262 },
    { id: "telegram", name: "Telegram", short: "Te", hue: 232 },
    { id: "messages", name: "Google Messages", short: "Gm", hue: 205 },
    { id: "messenger", name: "Messenger", short: "Me", hue: 300 },
    { id: "instagram", name: "Instagram", short: "In", hue: 10 },
    { id: "linkedin", name: "LinkedIn", short: "Li", hue: 245 },
    { id: "discord", name: "Discord", short: "Di", hue: 280 },
];
/** One account on each network, and a second on WhatsApp to tell apart. */
export const ACCOUNTS: Account[] = [
    ...NETWORKS.map((n) => ({ id: `${n.id}-1`, networkId: n.id, label: n.id === "whatsapp" ? "Personal" : n.name })),
    { id: "whatsapp-2", networkId: "whatsapp", label: "Work" },
];

/** Takes every type of file, with a caption. */
const any: FileRule = { types: ["*/*"], caption: true };
/** What a network takes that allows nearly everything. */
const files = {
    image: any,
    sticker: { types: ["image/png", "image/webp"], caption: false },
    video: any,
    gif: any,
    audio: any,
    voice: any,
    file: any,
};
/** A network that allows everything the app can do. */
export const FULL: Capabilities = {
    reply: true,
    react: true,
    edit: true,
    delete: true,
    files,
    location: true,
    polls: { maxOptions: 12, maxLength: 100 },
    timers: { from: ["sending"], seconds: [86_400, 604_800, 7_776_000] },
    group: { name: true, about: true, add: true, remove: true },
    deleteChat: true,
    formatting: ["b", "i", "s", "spoiler", "code", "pre", "quote", "ul", "ol", "a", "mention"],
};
/** A network with few features, to show what the app then leaves out. */
export const BASIC: Capabilities = {
    reply: false,
    react: true,
    reactions: ["👍", "❤️", "😂"],
    files: { image: { types: ["image/*"], caption: false, maxBytes: 1_048_576 } },
};

/** What an invented contact card holds. */
export const CARD = [
    "BEGIN:VCARD",
    "VERSION:3.0",
    "FN:Harbour Vans",
    "TEL;type=WORK:+1 555 0100",
    "EMAIL:book@vans.example",
    "END:VCARD",
].join("\r\n");

/** Picks an item from a list by a number from 0 up to, but not including, 1. */
export function pick<T>(list: readonly T[], at: number): T {
    const item = list[Math.floor(at * list.length)];
    if (item === undefined) throw new Error("Nothing to pick from");
    return item;
}

/** First names for people in the archive. */
export const FIRST = [
    "Amara",
    "Bastien",
    "Chidi",
    "Daniela",
    "Eun-ji",
    "Farid",
    "Greta",
    "Hamza",
    "Ingrid",
    "Jonah",
    "Kavya",
    "Leif",
    "Mirela",
    "Nadia",
    "Oskar",
    "Priya",
    "Quentin",
    "Rosalind",
    "Soren",
    "Tala",
    "Ulrike",
    "Viktor",
    "Wanjiru",
    "Ximena",
    "Yusuf",
    "Zofia",
];
/** Last names for people in the archive. */
export const LAST = [
    "Okafor",
    "Lindqvist",
    "Marchetti",
    "Haddad",
    "Novak",
    "Pereira",
    "Tanaka",
    "Whitlock",
    "Ibarra",
    "Kowalska",
    "Mensah",
    "Rao",
];
/** Messages to fill a history with. */
export const LINES = [
    "Can you send me the address again?",
    "Running ten minutes late, sorry",
    "That works for me",
    "The parcel arrived, thank you",
    "Did you see the train times changed?",
    "I left the keys with the neighbour",
    "Let me check and get back to you",
    "Same place as last time?",
    "The plumber is coming on Tuesday between eight and twelve, so someone needs to be in",
    "Sounds good",
    "Happy birthday!",
    "I'll bring the salad",
    "Could we move it to Thursday?",
    "Here's the version with your notes in it",
    "Haha, exactly",
    "No rush at all",
];

/** Small repeatable generator, so screenshots and tests always see the same chats. */
export function random(seed: number): () => number {
    let s = seed;
    return () => {
        s = (s * 1664525 + 1013904223) % 4294967296;
        return s / 4294967296;
    };
}

/** A minute in milliseconds. */
export const MIN = 60_000;
/** An hour in milliseconds. */
export const HOUR = 60 * MIN;
/** A day in milliseconds. */
export const DAY = 24 * HOUR;
/** How many messages load at a time. */
export const PAGE = 40;

/** The id of the person using the demo. */
export const ME = "me";
/** Makes the members of a chat from their names, with the person themself first. */
export const people = (...names: string[]): Participant[] => [
    { id: ME, name: "You", role: "self" },
    ...names.map((name) => ({ id: name, name, role: "person" as const, picture: faceOf(name) })),
];

/** The address of an invented person's picture, which the demo draws itself. */
export const faceOf = (name: string): string => `demo:${name}`;

/** A text that mentions the person using the demo between these words. */
export const naming = (before: string, after: string): Partial<Message> => {
    const you: Rich = { tag: "mention", person: ME, children: ["@You"] };
    return { body: { kind: "text", text: `${before}@You${after}`, rich: [before, you, after] } };
};

/** A reply to a message of the person using the demo. */
export const answering = (id: string, quoted: string, text: string): Partial<Message> => ({
    body: { kind: "text", text },
    replyTo: { id, senderName: "You", text: quoted },
});

/** Older messages, the same each time for the same chat. */
export function history(id: string, names: string[], end: number, count: number): Message[] {
    const r = random(hueOf(id));
    const out: Message[] = [];
    let at = end;
    for (let i = 0; i < count; i++) {
        const mine = r() < 0.4;
        const who = pick(names, r());
        out.push({
            id: `${id}-h${i}`,
            chatId: id,
            senderId: mine ? ME : who,
            senderName: mine ? "You" : who,
            ...(mine ? {} : { senderPicture: faceOf(who) }),
            mine,
            at,
            body: { kind: "text", text: pick(LINES, r()) },
            ...(mine ? { delivery: "delivered" as const } : {}),
        });
        at -= (r() < 0.6 ? r() * 4 : r() * 400) * MIN;
    }
    return out.toReversed();
}

/** What someone set in Beeper's own apps. */
export const marks = (now: number): { labels: Label[]; reminders: Reminder[] } => ({
    labels: [{ id: "cabin", name: "Cabin weekend", colour: 8, chatIds: ["nadia-wa", "studio"] }],
    reminders: [
        { chatId: "daniela", messageId: "daniela-1", at: now + 3 * HOUR },
        { chatId: "nadia-wa", messageId: "nadia-wa-0", at: now + 50 * HOUR },
    ],
});
