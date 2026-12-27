import type { Add } from "./adding.ts";
import { BASIC } from "./invented.ts";

/** People the person hasn't written with yet, on networks that differ in what can be done about them. */
export function requests(add: Add): void {
    add(
        "stranger",
        "Wanjiru Marchetti",
        "linkedin-1",
        300,
        [
            [
                "Wanjiru Marchetti",
                "Hello! We met at the lighthouse fair in October. I'm putting together a small exhibition and wondered if you'd like to lend two of your prints",
            ],
        ],
        { aside: "request", capabilities: { ...BASIC, requests: { button: true }, deleteChat: true } },
    );
    add(
        "garden",
        "Garden swap",
        "signal-1",
        1500,
        [
            ["Ulrike", "Welcome, everyone", 40],
            ["Ximena", "Anyone have spare tomato seedlings?"],
        ],
        {
            aside: "request",
            group: true,
            capabilities: { ...BASIC, requests: { button: false }, deleteChat: true },
        },
    );
    add("prize", "Prize desk", "instagram-1", 2900, [["Prize desk", "You have won! Reply to claim"]], {
        aside: "request",
        capabilities: BASIC,
    });
}
