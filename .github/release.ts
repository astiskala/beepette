/** @file Works out the version of a release from its commits. Run by itself, it prints that version. */

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import semver from "semver";

/**
 * The version after `base`. The strongest change in these commit messages decides, so that builds that were skipped
 * count too.
 */
export function nextVersion(base: string, messages: string[]): string {
    if (!messages.length) return base;
    const breaking = /^(?:[\w-]+(?:\([^)]+\))?!:|BREAKING[ -]CHANGE:)/m;
    const feature = /^feat(?:\([^)]+\))?:/;
    const bump = messages.some((m) => breaking.test(m))
        ? "major"
        : messages.some((m) => feature.test(m))
          ? "minor"
          : "patch";
    const next = semver.inc(base, bump);
    if (!next) throw new Error(`"${base}" isn't a version`);
    return next;
}

/**
 * The version for the current commit, counted from the last release before it. It ignores prereleases and tags on
 * unrelated branches. A rerun of the tagged revision keeps its version.
 */
export function release(git: (...args: string[]) => string): string {
    const tags = git("tag", "--merged", "HEAD", "--list", "v*")
        .split("\n")
        .filter((t) => semver.valid(t) && !semver.prerelease(t) && "v" + semver.valid(t) === t);
    const tag = semver.rsort(tags)[0];
    const base = tag ? tag.slice(1) : (JSON.parse(readFileSync("package.json", "utf8")) as { version: string }).version;
    const messages = git("log", "--format=%B", "-z", tag ? tag + "..HEAD" : "-1")
        .split("\0")
        .filter(Boolean);
    return nextVersion(base, messages);
}

if (import.meta.main) {
    console.log(release((...args) => execFileSync("git", args, { encoding: "utf8" })));
}
