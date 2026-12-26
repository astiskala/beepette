import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import semver from "semver";

/** Use the strongest change since the last production tag, including skipped builds. */
export function nextVersion(base, messages) {
    if (!messages.length) return base;
    const breaking = /^(?:[\w-]+(?:\([^)]+\))?!:|BREAKING[ -]CHANGE:)/m;
    const feature = /^feat(?:\([^)]+\))?:/;
    const bump = messages.some((m) => breaking.test(m))
        ? "major"
        : messages.some((m) => feature.test(m))
          ? "minor"
          : "patch";
    return semver.inc(base, bump);
}

/** Ignore prereleases and tags on unrelated branches. A rerun of the tagged revision keeps its version. */
export function release(git) {
    const tags = git("tag", "--merged", "HEAD", "--list", "v*")
        .split("\n")
        .filter((t) => semver.valid(t) && !semver.prerelease(t) && "v" + semver.valid(t) === t);
    const tag = semver.rsort(tags)[0];
    const base = tag ? tag.slice(1) : JSON.parse(readFileSync("package.json", "utf8")).version;
    const messages = git("log", "--format=%B", "-z", tag ? tag + "..HEAD" : "-1")
        .split("\0")
        .filter(Boolean);
    return nextVersion(base, messages);
}

if (import.meta.main) {
    console.log(release((...args) => execFileSync("git", args, { encoding: "utf8" })));
}
