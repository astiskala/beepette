import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";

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
            "src/domain/model.ts": 'import "../ui/view.ts";',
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
                "--config",
                resolve(".dependency-cruiser.js"),
                "--output-type",
                "json",
            ],
            { cwd, encoding: "utf8" },
        );
        assert.ok(result.stdout, result.stderr);
        const { violations } = JSON.parse(result.stdout).summary;
        assert.deepEqual(
            violations.map(({ rule, from, to }) => [rule.name, from, to]).sort(),
            [
                ["main-boundary", "src/main.tsx", "src/matrix/writer.ts"],
                ["worker-boundary", "src/sw.ts", "src/storage/vault.ts"],
                ["sdk-loads-late", "src/matrix/app.ts", "src/matrix/helper.ts"],
                ["sdk-loads-late", "src/matrix/saved.ts", "src/matrix/session.ts"],
                ["snapshot-writer-boundary", "src/matrix/snapshotWriter.ts", "src/matrix/session.ts"],
                ["draft-store-boundary", "src/matrix/draftStore.ts", "src/matrix/writer.ts"],
                ["no-test-code-in-app", "src/matrix/writer.ts", "src/matrix/testing.ts"],
                ["ui-boundary", "src/ui/view.ts", "src/matrix/session.ts"],
                ["domain-boundary", "src/domain/model.ts", "src/ui/view.ts"],
            ].sort(),
        );
    } finally {
        rmSync(cwd, { recursive: true, force: true });
    }
});
