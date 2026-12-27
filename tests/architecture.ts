/**
 * @file Tests the import rules in .dependency-cruiser.js on a small project that breaks them, and against
 * docs/architecture.md.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import type { IConfiguration } from "dependency-cruiser";

const { default: cruiser } = (await import(resolve(".dependency-cruiser.js"))) as { default: IConfiguration };

/** The part of the report that names each broken rule. */
interface Cruise {
    summary: { violations: { rule: { name: string }; from: string; to: string }[] };
}

// Run the real resolver on a throwaway project. Deliberately broken imports never enter the app graph.
test("the architecture rules distinguish lazy startup, tests and runtime dependencies", () => {
    const cwd = mkdtempSync(join(tmpdir(), "beepette-layers-"));
    try {
        const files = {
            "tsconfig.json": '{"compilerOptions":{"module":"ESNext","moduleResolution":"bundler"}}',
            "src/main.tsx": 'import("./matrix/app.ts"); import("./matrix/writer.ts");',
            "src/sw.ts": 'import "./storage/vault.ts";',
            "src/storage/vault.ts": "export {};",
            "src/matrix/app.ts":
                'import type { Session } from "./session.ts"; import("./session.ts"); import "./draftStore.ts"; import "./helper.ts"; import "./saved.ts"; import "./snapshotWriter.ts";',
            "src/matrix/snapshotWriter.ts": 'import "./session.ts";',
            "src/matrix/saved.ts": 'import "./session.ts";',
            "src/matrix/session.ts": 'import "./writer.ts"; export type Session = string;',
            "src/matrix/helper.ts": 'import "./session.ts";',
            "src/matrix/draftStore.ts": 'import type { Drafts } from "../source/source.ts"; import "./writer.ts";',
            "src/matrix/writer.ts": 'import "./testing.ts";',
            "src/matrix/testing.ts": "export {};",
            "src/matrix/writer.test.ts": 'import "./testing.ts";',
            "src/source/source.ts": "export type Drafts = string;",
            "src/ui/view.ts": 'import "../matrix/session.ts";',
            "src/domain/model.ts": 'import "../ui/view.ts"; import "node:fs";',
            "src/domain/model.test.ts": 'import "node:fs";',
            "src/utils/dates.ts": 'import "../storage/vault.ts";',
            "src/demo/demo.ts": 'import "../../monitor/events.ts";',
            "monitor/worker.ts": 'import "cloudflare:workers"; import "./events.ts"; import "./smoke.ts";',
            "monitor/events.ts": "export {};",
            "monitor/smoke.ts": 'import "../src/storage/vault.ts";',
        };
        for (const [name, code] of Object.entries(files)) {
            const file = join(cwd, name);
            mkdirSync(dirname(file), { recursive: true });
            writeFileSync(file, code);
        }
        const result = spawnSync(
            process.execPath,
            [
                resolve("node_modules/dependency-cruiser/bin/dependency-cruiser.mjs"),
                "src",
                "monitor",
                "--config",
                resolve(".dependency-cruiser.js"),
                "--output-type",
                "json",
            ],
            { cwd, encoding: "utf8" },
        );
        assert.ok(result.stdout, result.stderr);
        const { violations } = (JSON.parse(result.stdout) as Cruise).summary;
        assert.deepEqual(
            violations.map(({ rule, from, to }) => `${rule.name}: ${from} -> ${to}`).sort(),
            [
                "main-boundary: src/main.tsx -> src/matrix/writer.ts",
                "worker-boundary: src/sw.ts -> src/storage/vault.ts",
                "sdk-loads-late: src/matrix/app.ts -> src/matrix/helper.ts",
                "sdk-loads-late: src/matrix/saved.ts -> src/matrix/session.ts",
                "snapshot-writer-boundary: src/matrix/snapshotWriter.ts -> src/matrix/session.ts",
                "draft-store-boundary: src/matrix/draftStore.ts -> src/matrix/writer.ts",
                "no-test-code-in-app: src/matrix/writer.ts -> src/matrix/testing.ts",
                "ui-boundary: src/ui/view.ts -> src/matrix/session.ts",
                "domain-boundary: src/domain/model.ts -> src/ui/view.ts",
                "no-node-in-app: src/domain/model.ts -> fs",
                "every-file-has-a-layer: src/utils/dates.ts -> src/storage/vault.ts",
                "app-stands-alone: src/demo/demo.ts -> monitor/events.ts",
                "monitor-worker-boundary: monitor/worker.ts -> monitor/smoke.ts",
                "scripts-stand-alone: monitor/smoke.ts -> src/storage/vault.ts",
            ].sort(),
        );
    } finally {
        rmSync(cwd, { recursive: true, force: true });
    }
});

test("every folder in src has a rule, and docs/architecture.md says the same", () => {
    const folders = readdirSync("src", { withFileTypes: true }).filter((entry) => entry.isDirectory());
    const names = folders.map((folder) => folder.name).sort();
    const allowed = (layer: string) =>
        /only use (.+)\.$/.exec(
            cruiser.forbidden?.find((rule) => rule.name === `${layer}-boundary`)?.comment ?? "",
        )?.[1];
    const rows = readFileSync("docs/architecture.md", "utf8").matchAll(
        /^\| `src\/(\w+)` +\|[^|]+\| ([^|]*[^| ]) +\|$/gm,
    );
    const documented = new Map([...rows].map(([, name = "", uses = ""]) => [name, uses]));
    /** The table says it in words where a list would be long. */
    const listed = (layer: string) => {
        const uses = documented.get(layer) ?? "";
        if (uses === "nothing else") return "itself";
        const but = /^all but (.+)$/.exec(uses)?.[1];
        const mentioned = [...uses.matchAll(/`(\w+)`/g)].map(([, name = ""]) => name);
        return (but ? names.filter((name) => name !== layer && !mentioned.includes(name)) : mentioned)
            .sort()
            .join(", ");
    };
    assert.deepEqual([...documented.keys()].sort(), names);
    for (const name of names) assert.equal(listed(name), allowed(name)?.split(", ").sort().join(", "), name);
});
