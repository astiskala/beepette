import assert from "node:assert/strict";
import test from "node:test";
import { nextVersion, release } from "./release.ts";

test("the strongest change wins across all unpublished commits", () => {
    assert.equal(nextVersion("0.1.0", ["Fix the icon"]), "0.1.1");
    assert.equal(nextVersion("0.1.0", ["feat(monitor): add checks", "fix: typo"]), "0.2.0");
    for (const message of ["fix(api)!: remove option", "change\n\nBREAKING CHANGE: incompatible", "feat!: replace"]) {
        assert.equal(nextVersion("1.9.9", ["feat: add", message]), "2.0.0");
    }
});

test("the highest stable version is reused on retries", () => {
    const git = (command: string, ...args: string[]) => {
        if (command === "tag") return "v1.9.1\nv1.10.0\nv2.0.0-beta.1\nvbad\n";
        assert.equal(args.at(-1), "v1.10.0..HEAD");
        return "";
    };
    assert.equal(release(git), "1.10.0");
});
