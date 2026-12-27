import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join, normalize } from "node:path";
import test from "node:test";

const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard"], { encoding: "utf8" })
    .trim()
    .split("\n")
    .filter((f) => existsSync(f));
const docs = files.filter((f) => f.endsWith(".md"));
const names = new Set(files.map((f) => basename(f)));
const { scripts } = JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> };

/** Whether the project holds this file or folder. */
const exists = (path: string) => files.some((f) => f === path || f.startsWith(`${path.replace(/\/$/, "")}/`));

/** The address GitHub gives a heading. */
const anchorOf = (heading: string) =>
    heading
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s_-]/gu, "")
        .trim()
        .replace(/\s/g, "-");

/** What each match of a pattern holds in its first group that matched. */
const found = (text: string, pattern: RegExp): string[] =>
    [...text.matchAll(pattern)].flatMap((m) => m.slice(1).find(Boolean) ?? []);

/** Where a document's links and pictures lead, leaving out other sites. */
const targetsIn = (text: string) =>
    found(text, /\]\(<?([^)\s>]+)|\b(?:src|srcset|href)="([^"\s]+)"|^\[[^\]]+\]: (\S+)/gm).filter(
        (target) => !/^(?:https?|mailto):/.test(target),
    );

for (const doc of docs) {
    const text = readFileSync(doc, "utf8");

    test(`${doc} links to files and headings that exist`, () => {
        const broken = targetsIn(text).filter((target) => {
            const [path, anchor] = target.split("#");
            const file = path ? normalize(join(dirname(doc), path)) : doc;
            if (!exists(file)) return true;
            if (!anchor) return false;
            const headings = found(readFileSync(file, "utf8"), /^#+ (.+)$/gm).map(anchorOf);
            return !headings.includes(anchor);
        });
        assert.deepEqual(broken, []);
    });

    test(`${doc} defines every link it names`, () => {
        const defined = found(text, /^\[([^\]]+)\]: /gm);
        const used = found(text, /\]\[([^\]]+)\]/g);
        assert.deepEqual([...new Set(used)].sort(), [...new Set(defined)].sort());
    });

    test(`${doc} names files and commands that exist`, () => {
        const code = found(text, /`([^`\n]+)`/g);
        const paths = code.filter((c) => /^[\w./-]+\.(?:tsx?|mjs|js|sh|md|json|yml)$/.test(c));
        const missing = paths.filter((p) => (p.includes("/") ? !exists(p) : !names.has(p)));
        const commands = found(text, /npm run ([\w:]+)/g);
        assert.deepEqual([...missing, ...commands.filter((c) => !(c in scripts))], []);
    });
}

test("every document can be reached from the README", () => {
    const reached = new Set(["README.md"]);
    for (const doc of reached)
        for (const target of targetsIn(readFileSync(doc, "utf8"))) {
            const file = normalize(join(dirname(doc), target.replace(/#.*/, "") || basename(doc)));
            if (docs.includes(file)) reached.add(file);
        }
    // Coding agents look for this one by its name.
    assert.deepEqual(
        docs.filter((doc) => !reached.has(doc) && doc !== "AGENTS.md"),
        [],
    );
});

const code = files.filter((f) => /^src\/.*\.tsx?$/.test(f) && !/(?:\.test|\/testing)\.tsx?$/.test(f));

test("docs/protocol.md lists every Beeper and unstable Matrix field the code uses", () => {
    const protocol = readFileSync("docs/protocol.md", "utf8");
    const listed = new Set(found(protocol, /`([\w.:-]+)`/g));
    const field = /["'`](?:com\.(?:beeper|famedly)|fi\.mau|org\.matrix\.msc\d|beeper:)[\w.:-]*/g;
    const used = code.flatMap((f) => (readFileSync(f, "utf8").match(field) ?? []).map((name) => name.slice(1)));
    assert.ok(used.length > 0);
    assert.deepEqual(
        [...new Set(used)].filter((name) => !listed.has(name)),
        [],
    );
});

test("comments in the code name documents that exist", () => {
    const named = code.flatMap((f) => readFileSync(f, "utf8").match(/\bdocs\/[\w./-]+/g) ?? []);
    assert.deepEqual(
        named.filter((path) => !exists(path.replace(/\.$/, ""))),
        [],
    );
});

test("docs/self-hosting.md sends every header that the build needs", () => {
    const block = /const HEADERS = \{([^}]+)\}/.exec(readFileSync("vite.config.ts", "utf8"))?.[1] ?? "";
    const headers = [...block.matchAll(/"([\w-]+)": "([^"]+)"/g)].map((m) => `${m[1]} "${m[2]}"`);
    const guide = readFileSync("docs/self-hosting.md", "utf8");
    assert.ok(headers.length > 0);
    assert.deepEqual(
        headers.filter((header) => !guide.includes(header)),
        [],
    );
});
