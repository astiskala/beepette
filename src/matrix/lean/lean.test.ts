import { globToRegexp } from "matrix-js-sdk/lib/utils.js";
import { UnstableValue } from "matrix-js-sdk/lib/NamespacedValue.js";
import { describe, expect, it } from "vitest";
import * as calls from "./calls.ts";
import { ExtensibleEvents, M_POLL_START, UnstableValue as Ours } from "./events.ts";
import { RE2JS } from "./globs.ts";
import unhomoglyph from "./lookalikes.ts";

/** Matches as the library does for a word in a message. */
const word = (glob: string, text: string) =>
    RE2JS.compile(`(?:^|\\W)(${globToRegexp(glob)})(?:\\W|$)`, RE2JS.CASE_INSENSITIVE).test(text);
/** Matches as the library does for a whole value, such as the id of a chat. */
const whole = (glob: string, text: string) => RE2JS.compile(`^(${globToRegexp(glob)})$`).test(text);

describe("the patterns of push rules", () => {
    it.each([
        ["ada", "Hi Ada!", true],
        ["ada", "ada", true],
        ["ada", "adamant", false],
        ["ada", "Canada", false],
        ["ada", "canada ada", true],
        ["ada l", "ask ada l, please", true],
        ["a*a", "say alpha", true],
        ["a?a", "aba", true],
        ["a?a", "aa", false],
        ["a.a", "aba", false],
        ["a+", "a+", true],
        ["é", "née é", true],
        ["Σ", "ς", true],
        ["s", "ſ", true],
        ["ß", "ẞ", true],
        ["i", "İ", false],
        ["*", "", true],
        ["ada", "", false],
    ])("finds %s in “%s”: %s", (glob, text, found) => {
        expect(word(glob, text)).toBe(found);
    });
    it("matches a whole value, with its case", () => {
        expect([whole("!a:s", "!a:s"), whole("!a:s", "!a:s2"), whole("!a:*", "!a:s2"), whole("!A:s", "!a:s")]).toEqual([
            true,
            false,
            true,
            false,
        ]);
    });
    it("finds a pattern anywhere if the library asks for that", () => {
        expect(RE2JS.compile("b.d").test("abcde")).toBe(true);
    });
    it("matches nothing with the pattern that stands for nothing, and refuses one it can't read", () => {
        expect(RE2JS.compile("^([^\\s\\S])$").test("a")).toBe(false);
        expect(() => RE2JS.compile("a|b")).toThrow("Unknown pattern");
    });
    it("isn't held up by a pattern made to be slow", () => {
        const start = performance.now();
        expect(word(`${"a*".repeat(50)}b`, "a".repeat(20_000))).toBe(false);
        expect(performance.now() - start).toBeLessThan(2000);
    });
});

describe("the parts of the library that are left out", () => {
    it("says there are no calls, and lets the client start and stop what handles them", () => {
        expect([calls.supportsMatrixCall(), calls.createNewMatrixCall()]).toEqual([false, null]);
        const handler = new calls.CallEventHandler();
        expect(() => {
            handler.start();
            handler.stop();
        }).not.toThrow();
        expect(calls.createRtcTransportsCachedValue()).toBeInstanceOf(calls.CallEventHandler);
    });
    it("keeps the names of a poll, and leaves reading one to Beepette", () => {
        expect(Ours).toBe(UnstableValue);
        expect(M_POLL_START.matches("org.matrix.msc3381.poll.start")).toBe(true);
        expect(ExtensibleEvents).toHaveProperty("parse");
        expect(ExtensibleEvents.parse).not.toThrow();
    });
    it("leaves a name as it is", () => {
        expect(unhomoglyph("Аda")).toBe("Аda");
    });
});
