/**
 * @file Tests the import rules in .dependency-cruiser.js on a small project that breaks them, and against
 * docs/architecture.md. Also tests the lint rules, and that the app and its monitor agree on the features to count.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import type { IConfiguration } from "dependency-cruiser";
import { ESLint } from "eslint";
import { build } from "vite";
import { usage } from "../monitor/events.ts";
import { useUi } from "../src/ui/state.ts";
import { changes } from "../src/ui/usage.ts";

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
            "src/storage/vault.ts": "export type Vault = string;",
            "src/matrix/app.ts":
                'import type { Session } from "./session.ts"; import("./session.ts"); import "./draftStore.ts"; import "./helper.ts"; import "./saved.ts"; import "./snapshotWriter.ts";',
            "src/matrix/snapshotWriter.ts": 'import "./session.ts";',
            "src/matrix/saved.ts": 'import "./session.ts";',
            "src/matrix/session.ts": 'import "./writer.ts"; export type Session = string;',
            "src/matrix/helper.ts":
                'import "./session.ts"; import type { Raw } from "./rawClient.ts"; import type { Vault } from "../storage/vault.ts";',
            "src/matrix/pins.ts": 'import "./rawClient.ts";',
            "src/matrix/syncStore.ts": 'import "../storage/vault.ts";',
            "src/matrix/rawClient.ts": "export type Raw = string;",
            "src/matrix/draftStore.ts": 'import type { Drafts } from "../source/source.ts"; import "./writer.ts";',
            "src/matrix/writer.ts": 'import "./testing.ts";',
            "src/matrix/testing.ts": "export {};",
            "src/matrix/writer.test.ts": 'import "./testing.ts";',
            "src/source/source.ts": "export type Drafts = string;",
            "src/ui/App.tsx": 'import("../domain/contacts.ts");',
            "src/domain/contacts.ts": "export {};",
            "src/ui/Start.tsx": 'import "./App.tsx"; import "../domain/contacts.ts";',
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
                "few-write-beyond-the-types: src/matrix/helper.ts -> src/matrix/rawClient.ts",
                "few-open-the-vault: src/matrix/helper.ts -> src/storage/vault.ts",
                "snapshot-writer-boundary: src/matrix/snapshotWriter.ts -> src/matrix/session.ts",
                "draft-store-boundary: src/matrix/draftStore.ts -> src/matrix/writer.ts",
                "no-test-code-in-app: src/matrix/writer.ts -> src/matrix/testing.ts",
                "load-on-demand: src/ui/Start.tsx -> src/ui/App.tsx",
                "load-on-demand: src/ui/Start.tsx -> src/domain/contacts.ts",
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

test("the build rejects a heavy sign-in even across chunks, and an oversized file loaded later", async () => {
    const inflated = (path: string, bytes: number) =>
        build({
            logLevel: "silent",
            build: { write: false },
            plugins: [
                {
                    name: "inflate",
                    generateBundle(_, bundle) {
                        for (const file of Object.values(bundle)) {
                            if (file.type === "chunk" && file.facadeModuleId?.endsWith(path)) {
                                file.code += " ".repeat(bytes);
                            }
                        }
                    },
                },
            ],
        });
    await assert.rejects(inflated("src/ui/Start.tsx", 100_000), /Sign-in scripts over budget/);
    await assert.rejects(inflated("src/matrix/session.ts", 200_000), /Inbox scripts over budget/);
    await assert.rejects(inflated("src/ui/App.tsx", 500_001), /exceeds 500 kB/);
});

test("the build rejects library code that was left out on purpose", async () => {
    // Only the SDK depends on it, so it has to be found from there.
    const unwanted = createRequire(import.meta.resolve("matrix-js-sdk")).resolve("unhomoglyph");
    const back = build({
        logLevel: "silent",
        build: { write: false },
        plugins: [
            {
                name: "bring-back",
                enforce: "pre",
                transform(code, id) {
                    if (!id.endsWith("src/ui/Start.tsx")) return undefined;
                    return `import alike from ${JSON.stringify(unwanted)}; globalThis.alike = alike; ${code}`;
                },
            },
        ],
    });
    await assert.rejects(back, /Unwanted code in .*unhomoglyph/);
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

/** Code that only some files may hold, the one where it belongs, and what the others are told. */
const RESERVED = [
    ["guard.typing.set(1, 2);", "src/matrix/guard.ts", "allowing()"],
    ["this.guard.merging.delete(1);", "src/matrix/guard.ts", "allowing()"],
    ["void client.createRoom({});", "src/matrix/starting.ts", "may change anything at Beeper"],
    ["void raw(client).sendEvent(1);", "src/matrix/writer.ts", "may change anything at Beeper"],
    ["void client.setAccountDataRaw(1);", "src/matrix/pins.ts", "may change anything at Beeper"],
    ["void globalThis.fetch(1);", "src/matrix/guard.ts", "src/matrix/guard.ts"],
    ["void globalThis.fetch(1);", "src/ui/klipy.ts", "src/matrix/guard.ts"],
    ["navigator.sendBeacon(1);", "src/ui/health.ts", "fault reports"],
    ["localStorage.clear();", "src/ui/state.ts", "src/storage/vault.ts"],
    ["indexedDB.open(1);", "src/storage/vault.ts", "src/storage/vault.ts"],
] as const;

test("the lint rules keep requests, permissions and storage in the files that own them", async () => {
    const lint = new ESLint({ ruleFilter: ({ ruleId }) => ruleId.startsWith("no-restricted-") });
    /** What the restrictions say about this code in this file. */
    const told = async (code: string, filePath: string) =>
        (await lint.lintText(code, { filePath })).flatMap((r) =>
            r.messages.filter((m) => m.ruleId?.startsWith("no-restricted-")).map((m) => m.message),
        );
    for (const [code, owner, says] of RESERVED) {
        const [first = "", ...more] = await told(code, "src/matrix/history.ts");
        assert.ok(first.includes(says) && !more.length, `${code} ${first}`);
        assert.deepEqual(await told(code, owner), [], `${code} in ${owner}`);
    }
    // What is reserved for one file leaves the other rules on there.
    assert.equal((await told("a.innerHTML = 1 as never;", "src/matrix/guard.ts")).length, 2);
    assert.equal((await told("void fetch(1); new WebSocket(1);", "src/matrix/history.ts")).length, 2);
});

/** Code that compiles and goes wrong later, with the rule that stops it. */
const TRAPS = [
    ["useSyncExternalStore(l => source.subscribe(l), read);", "no-restricted-syntax"],
    ["useVirtualizer({ getItemKey: i => rows[i].id });", "no-restricted-syntax"],
    ["useUi();", "no-restricted-syntax"],
    ["list.sort(byName);", "no-restricted-syntax"],
    ["[...list].reverse();", "no-restricted-syntax"],
    ["let n = 0; export const add = async () => { n += await next(); };", "require-atomic-updates"],
    ["useEffect(() => { setTimeout(tick, 1); }, []);", "leaks/no-leaked-timeout"],
    ["useEffect(() => { setInterval(tick, 1); }, []);", "leaks/no-leaked-interval"],
    ['useEffect(() => { window.addEventListener("focus", tick); }, []);', "leaks/no-leaked-event-listener"],
    ["const size = big ? 3 : small ? 1 : 2;", "no-nested-ternary"],
    ["list.forEach((x) => show(x));", "unicorn/no-for-each"],
    ["let all = []; for (const x of list) all = all.concat(x.items);", "unicorn/no-array-concat-in-loop"],
    ["const first = list.filter((x) => x.mine)[0];", "unicorn/prefer-array-find"],
    ["const some = list.filter((x) => x.mine).length > 0;", "unicorn/prefer-array-some"],
    ['const first = name.split(" ")[0];', "unicorn/prefer-split-limit"],
    ['el.addEventListener("touchmove", () => moved());', "unicorn/require-passive-events"],
    ["export const kind = /a|b$/;", "sonarjs/anchor-precedence"],
    ["if (['a', 'b'].indexOf(name) > 0) show(name);", "sonarjs/index-of-compare-to-positive-number"],
    ["if (big) { show(1); } else { show(1); }", "sonarjs/no-all-duplicated-branches"],
    ["if (['a', 'b'].length >= 0) show(1);", "sonarjs/no-collection-size-mischeck"],
    ['const m = new Map(); m.set("a", x); m.set("a", y); show(m);', "sonarjs/no-element-overwrite"],
    ['const m = new Map(); show(m.get("a"));', "sonarjs/no-empty-collection"],
    ['"name".trim();', "sonarjs/no-ignored-return"],
    [
        "export const fits = (x: number) => { if (x > 1) return true; show(x); return true; };",
        "sonarjs/no-invariant-returns",
    ],
    ["export const keep = (x) => { const kept = []; kept.push(x); };", "sonarjs/no-unused-collection"],
    ["const sum = [].concat(list).reduce((a, b) => a + b);", "sonarjs/reduce-initial-value"],
    ["const rows = new Array(3).fill([]);", "unicorn/no-array-fill-with-reference-type"],
    ['void fetch("/", { method: "GET", body });', "unicorn/no-invalid-fetch-options"],
    ['el.removeEventListener("focus", () => tick());', "unicorn/no-invalid-remove-event-listener"],
    ["const on = async (e) => { await load(); show(e.currentTarget); };", "unicorn/no-late-current-target-access"],
    ["await Promise.all([load()]);", "unicorn/no-single-promise-in-promise-methods"],
    ["export const then = 1;", "unicorn/no-thenable"],
    ["const copy = new Uint8Array(Buffer.from(text).buffer);", "unicorn/no-unsafe-buffer-conversion"],
    ['const said = text.replace("name", name);', "unicorn/no-unsafe-string-replacement"],
    [`el.querySelector(\`[data-msg="\${id}"]\`);`, "unicorn/require-css-escape"],
    ["const link = /\\[([^\\]]+)\\]\\(/;", "regexp/no-super-linear-move"],
    ["const Row = ({ items = [] }) => <List items={items} />;", "react/no-unstable-default-props"],
    ["const Outer = () => { const Inner = () => <p />; return <Inner />; };", "react/no-nested-component-definitions"],
    ["const Row = () => { const [n] = useState(count(list)); return n; };", "react/use-state"],
    ["const Page = () => <Look.Provider value={{ dark: true }} />;", "react/no-unstable-context-value"],
] as const;

test("the lint rules stop habits that go wrong later or are hard to read", async () => {
    const lint = new ESLint({ ruleFilter: ({ ruleId }) => TRAPS.some(([, rule]) => rule === ruleId) });
    /** The rules that this code breaks in a component. */
    const broken = async (code: string) =>
        (
            await lint.lintText(`import { useEffect, useState } from "react"; ${code}`, {
                filePath: "src/ui/Toast.tsx",
            })
        ).flatMap((r) => r.messages.map((m) => m.ruleId));
    for (const [code, rule] of TRAPS) assert.deepEqual(await broken(code), [rule], code);
    const good =
        "useParts('view'); list.toSorted(byName); useEffect(() => { const t = setTimeout(tick, 1); return () => clearTimeout(t); }, []);";
    assert.deepEqual(await broken(good), []);
});

// The app and the Worker may not import each other, and one unknown name makes the Worker refuse the whole batch.
test("the monitoring Worker accepts every feature that the app counts", async () => {
    const state = useUi.getState();
    const names = ["active", ...Object.keys(changes(state, state))];
    const request = new Request("https://beepette.app/_reports/usage", {
        method: "POST",
        headers: { origin: "https://beepette.app" },
        body: JSON.stringify(Object.fromEntries(names.map((name) => [name, [1, 1]]))),
    });
    assert.deepEqual(
        await usage(request),
        names.map((name) => [name, 1, 1]),
    );
});
