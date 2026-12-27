/** @file The conversations written for the demo. The tests look for many of these names and words. */

import type { Chat, Message, Route } from "../domain/types.ts";
import { threadLines } from "./threads.ts";
import { answering, BASIC, HOUR, ME, MIN, naming } from "./invented.ts";

/**
 * Adds one chat with these lines: who, what, and how many minutes before the chat's last activity. That was
 * `minutesAgo` minutes before now.
 */
export type Add = (
    id: string,
    name: string,
    accountId: string | Route,
    minutesAgo: number,
    lines: [string, string | Partial<Message>, number?][],
    extra?: Partial<Chat>,
) => void;

/** The chats the demo opens with. */
export function invent(add: Add, now: number): void {
    add(
        "nadia-wa",
        "Nadia Haddad",
        "whatsapp-1",
        4,
        [
            ["Nadia Haddad", "The cabin is ours from Friday to Monday", 64],
            [ME, "Brilliant. How many are we?", 60],
            ["Nadia Haddad", "Seven, unless Leif brings his brother", 58],
            [
                "Nadia Haddad",
                { body: { kind: "image", name: "cabin.jpg", mime: "image/png", width: 1200, height: 800 } },
                57,
            ],
            [
                ME,
                {
                    id: "porch",
                    body: { kind: "text", text: "That porch! I'll sort the food if you handle the keys" },
                    reactions: [{ key: "🙌", label: "🙌", count: 1, mine: false }],
                },
                30,
            ],
            [
                "Nadia Haddad",
                answering(
                    "porch",
                    "That porch! I'll sort the food if you handle the keys",
                    "Deal. Could you check who eats what?",
                ),
                4,
            ],
            ["Nadia Haddad", "Also the last ferry is at 19:40, so nobody can be late", 4],
        ],
        { pinOrder: 1, unread: 2 },
    );
    add(
        "nadia-si",
        "Nadia Haddad",
        "signal-1",
        41,
        [
            [
                "Nadia Haddad",
                { body: { kind: "file", name: "cabin-booking.pdf", mime: "application/pdf", bytes: 284_000 } },
                50,
            ],
            ["Nadia Haddad", "Booking is in here, didn't want it on WhatsApp", 49],
            [ME, "Got it, thanks", 41],
        ],
        { pinOrder: 1 },
    );
    add(
        "family",
        "Sunday lunch",
        "whatsapp-1",
        12,
        [
            ["Tala Pereira", "Who's cooking this week?", 90],
            ["Oskar Pereira", "Not me, I did the last two", 84],
            [
                ME,
                {
                    body: { kind: "text", text: "I can do it, but it'll be soup" },
                    reactions: [
                        {
                            key: "❤️",
                            label: "❤️",
                            count: 2,
                            mine: false,
                            by: ["Tala Pereira", "Oskar Pereira"],
                        },
                        { key: "🍲", label: "🍲", count: 1, mine: true, by: ["You"] },
                    ],
                    seen: ["Tala Pereira", "Oskar Pereira"],
                },
                80,
            ],
            ["Tala Pereira", { body: { kind: "voice", name: "Voice message", mime: "audio/wav", seconds: 3 } }, 20],
            ["Oskar Pereira", naming("Soup is fine. ", " can you do it without celery?"), 12],
        ],
        {
            pinOrder: 2,
            unread: 5,
            mentions: 1,
            about: "Whoever cooks picks the film",
            timer: { seconds: 604_800, from: "sending" },
        },
    );
    add(
        "ingrid",
        "Ingrid Lindqvist",
        "signal-1",
        26,
        [
            ["Ingrid Lindqvist", "Did the landlord ever write back?", 130],
            [ME, "Not yet, I'll chase on Monday", 120],
            [
                "Ingrid Lindqvist",
                { body: { kind: "locked", reason: "The key for this message hasn't reached this browser yet." } },
                26,
            ],
        ],
        { pinOrder: 3 },
    );
    add(
        "chidi",
        "Chidi Okafor",
        "telegram-1",
        55,
        [
            ["Chidi Okafor", "Match starts at 8, usual place", 70],
            [
                "Chidi Okafor",
                {
                    body: {
                        kind: "location",
                        text: "Location: Harbour Arms",
                        at: { lat: 59.9112, long: 10.7579 },
                    },
                },
                69,
            ],
            [ME, { body: { kind: "text", text: "I'll be there. Save me a seat" }, edited: true }, 55],
        ],
        { pinOrder: 4 },
    );
    add(
        "studio",
        "Studio move",
        "whatsapp-2",
        9,
        [
            ["Viktor Rao", { body: { kind: "notice", text: "Viktor Rao joined" }, change: true }, 50],
            ["Greta Novak", "The van is booked for the 9th", 45],
            ["Greta Novak", { body: { kind: "file", name: "Harbour Vans.vcf", mime: "text/vcard", bytes: 180 } }, 44],
            [
                "Viktor Rao",
                { body: { kind: "sticker", name: "hills", mime: "image/png", width: 1200, height: 800 } },
                42,
            ],
            ["Viktor Rao", "Do we need boxes or crates?", 40],
            ["Greta Novak", "Crates. They stack, and the monitors won't fit in boxes anyway", 9],
        ],
        { unread: 2 },
    );
    add(
        "daniela",
        "Daniela Ibarra",
        "messages-1",
        33,
        [
            [ME, "Is the clinic open tomorrow?", 48],
            ["Daniela Ibarra", "Until noon. Ring the side bell", 33],
        ],
        { unread: 1, capabilities: BASIC },
    );
    add(
        "dentist",
        "Osei Dental",
        "messages-1",
        290,
        [
            ["Osei Dental", "Reply to choose a time in January", 10],
            [ME, { body: { kind: "text", text: "The 14th at ten, please" }, delivery: "accepted" }],
        ],
        { capabilities: BASIC, snoozedUntil: now + 20 * HOUR },
    );
    add(
        "kavya",
        "Kavya Rao",
        "linkedin-1",
        74,
        [
            [ME, "You and Greta should talk", 90],
            ["Kavya Rao", answering("kavya-0", "You and Greta should talk", "Thanks. We're speaking on Wednesday"), 74],
        ],
        { capabilities: {} },
    );
    add("jonah", "Jonah Whitlock", "messenger-1", 96, [
        ["Jonah Whitlock", "Still have that ladder?", 100],
        [
            ME,
            {
                body: { kind: "text", text: "Yes, come by any evening" },
                delivery: "failed",
                problem: "Beepette closed before it was sent.",
                queuedId: "ladder",
            },
            96,
        ],
    ]);
    add(
        "allotment",
        "Allotment committee",
        "whatsapp-1",
        140,
        [
            [
                "Rosalind Mensah",
                {
                    body: {
                        kind: "text",
                        text: "Water is off until Thursday. Bring: • gloves • a can",
                        rich: [
                            "Water is off until ",
                            { tag: "b", children: ["Thursday"] },
                            ". Bring:",
                            {
                                tag: "ul",
                                children: [
                                    { tag: "li", children: ["gloves"] },
                                    { tag: "li", children: ["a can"] },
                                ],
                            },
                        ],
                    },
                },
                170,
            ],
            ["Hamza Tanaka", { body: { kind: "deleted" } }, 150],
            [
                "Rosalind Mensah",
                {
                    body: { kind: "text", text: "The notice is at https://council.example/water" },
                    links: [
                        {
                            href: "https://council.example/water",
                            title: "Water works in the lane",
                            about: "No water from Tuesday to Thursday",
                            picture: 0,
                        },
                    ],
                },
                145,
            ],
            ["Rosalind Mensah", "Please close the gate after nine", 140],
        ],
        { unread: 14, muted: true },
    );
    add(
        "eunji",
        "Eun-ji Tanaka",
        "instagram-1",
        210,
        [
            ["Eun-ji Tanaka", { body: { kind: "call", video: true } }, 260],
            [
                "Eun-ji Tanaka",
                { body: { kind: "text", text: "Found the bookshop you were talking about" }, disappears: {} },
                210,
            ],
        ],
        { capabilities: BASIC, markedUnread: true },
    );
    add(
        "board",
        "Board game night",
        "discord-1",
        260,
        [
            ...threadLines("board", ME),
            [
                "Zofia",
                {
                    body: {
                        kind: "poll",
                        question: "What do we play on Friday?",
                        options: [
                            { id: "1", text: "The one with the lighthouses", count: 2, mine: false },
                            { id: "2", text: "The one with the trains", count: 1, mine: false },
                            { id: "3", text: "Something short", count: 0, mine: false },
                        ],
                        most: 1,
                        voters: 3,
                    },
                },
                300,
            ],
            ["Soren", "I vote for the one with the lighthouses", 280],
            ["Zofia", "Seconded", 270],
            [ME, "Fine, but I'm not reading the rules out loud again", 260],
        ],
        {
            lastActivity: now - 250 * MIN,
            preview: "Zofia reacted 👍 to “Fine, but I'm not reading the rules out loud again”",
        },
    );
    add("mixed", "Mirela Kowalska", { state: "conflict", names: ["Google Messages", "WhatsApp"] }, 380, [
        ["Mirela Kowalska", "New number, it's Mirela", 380],
    ]);
    add("nowhere", "Beeper updates", { state: "unknown" }, 60 * 30, [
        ["Beeper updates", "Your weekly summary is ready", 60 * 30],
    ]);
    add("stranger", "Wanjiru Marchetti", "linkedin-1", 300, [["Wanjiru Marchetti", "We met at the fair", 300]], {
        aside: "request",
        capabilities: { ...BASIC, requests: { button: true } },
    });
    add(
        "deals",
        "Bike shop",
        "whatsapp-1",
        690,
        [
            ["Bike shop", "Your service is due next month", 10],
            [
                ME,
                {
                    body: { kind: "text", text: "Can I bring it in on Monday?" },
                    delivery: "unknown",
                    queuedId: "service",
                },
                1,
            ],
            [
                ME,
                { body: { kind: "text", text: "The back brake squeals too" }, delivery: "waiting", queuedId: "brake" },
            ],
        ],
        { lowPriority: true },
    );
    add(
        "alumni",
        "Course alumni",
        "linkedin-1",
        900,
        [
            ["Quentin Marchetti", "Reunion poll closes tonight", 900],
            ["Ulrike Novak", naming("", " have you voted?"), 900],
        ],
        { lowPriority: true, unread: 3 },
    );
}
