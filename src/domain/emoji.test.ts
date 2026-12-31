import data from "emojibase-data/en/compact.json";
import { expect, it } from "vitest";
import { TONES, toned } from "./emoji.ts";

const skinsOf = (emoji: string) => data.find((e) => e.unicode === emoji)?.skins?.map((s) => s.unicode);

it("gives an emoji the person's skin tone, and leaves those without one alone", () => {
    expect(["👍", "❤️", "😂", "🙏"].map((e) => toned(e, "🏽"))).toEqual(["👍🏽", "❤️", "😂", "🙏🏽"]);
    expect(toned("👍", "")).toBe("👍");
});
it("gives everyone in an emoji the same tone", () => {
    expect(toned("👩‍🚀", "🏿", skinsOf("👩‍🚀"))).toBe("👩🏿‍🚀");
    expect(toned("🧑‍🤝‍🧑", "🏽", skinsOf("🧑‍🤝‍🧑"))).toBe("🧑🏽‍🤝‍🧑🏽");
});
it("finds every tone of every emoji that has them", () => {
    for (const { unicode, skins } of data.filter((e) => e.skins)) {
        for (const tone of TONES) {
            expect(
                skins?.map((s) => s.unicode),
                unicode,
            ).toContain(
                toned(
                    unicode,
                    tone,
                    skins?.map((s) => s.unicode),
                ),
            );
        }
    }
});
