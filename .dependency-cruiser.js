/** Module boundaries. docs/architecture.md explains them. */
const LAYERS = "domain|storage|source|beeper|demo|ui|matrix";
const TESTS = "(\\.test\\.tsx?$|^src/.*/testing\\.ts$|^src/.*/fixtures/)";
const layer = (name, allowed) => ({
    name: `${name}-boundary`,
    comment: `src/${name} may only use ${allowed.length ? allowed.join(", ") : "itself"}.`,
    severity: "error",
    from: { path: `^src/${name}/` },
    to: { path: "^src/", pathNot: `^src/(${[name, ...allowed].join("|")})/` },
});

export default {
    forbidden: [
        {
            name: "every-file-has-a-layer",
            comment: "A new folder in src needs a rule here and a row in docs/architecture.md.",
            severity: "error",
            from: { path: "^src/", pathNot: `^src/((${LAYERS})/|(main\\.tsx|sw\\.ts)$)` },
            to: {},
        },
        {
            name: "main-boundary",
            comment: "Only the composition root selects the live or demo source.",
            severity: "error",
            from: { path: "^src/main\\.tsx$" },
            to: { path: "^src/", pathNot: "^src/(ui/|demo/demo\\.ts$|matrix/app\\.ts$)" },
        },
        {
            name: "worker-boundary",
            comment: "The service worker caches build assets and has no account dependencies.",
            severity: "error",
            from: { path: "^src/sw\\.ts$" },
            to: { path: "^src/" },
        },
        {
            name: "snapshot-writer-boundary",
            comment: "Scheduling snapshots needs no SDK, storage or application imports.",
            severity: "error",
            from: { path: "^src/matrix/snapshotWriter\\.ts$" },
            to: {},
        },
        {
            name: "draft-store-boundary",
            comment: "The draft store uses only the draft contract and vault types.",
            severity: "error",
            from: { path: "^src/matrix/draftStore\\.ts$" },
            to: { pathNot: "^src/(source/source|storage/vault)\\.ts$" },
        },
        {
            name: "no-test-code-in-app",
            severity: "error",
            from: { path: "^src/", pathNot: TESTS },
            to: { path: TESTS },
        },
        {
            name: "no-node-in-app",
            comment: "The compiler knows Node's modules because the tests use them, but no browser has them.",
            severity: "error",
            from: { path: "^src/", pathNot: TESTS },
            to: { dependencyTypes: ["core"] },
        },
        {
            name: "app-stands-alone",
            comment: "The app never depends on its browser tests, its monitoring or the release scripts.",
            severity: "error",
            from: { path: "^src/" },
            to: { path: "^(tests|monitor|\\.github)/" },
        },
        {
            name: "scripts-stand-alone",
            comment: "Monitoring and releases have to work whatever state the app is in.",
            severity: "error",
            from: { path: "^(monitor|\\.github)/" },
            to: { path: "^(src|tests)/" },
        },
        {
            name: "monitor-worker-boundary",
            comment: "Cloudflare runs these two. They can't load a browser or a package.",
            severity: "error",
            from: { path: "^monitor/(worker|events)\\.ts$" },
            to: { pathNot: "^monitor/events\\.ts$|^cloudflare:workers$" },
        },
        layer("domain", []),
        layer("storage", []),
        layer("source", ["domain"]),
        layer("beeper", ["domain"]),
        layer("demo", ["domain", "source"]),
        layer("ui", ["domain", "source"]),
        layer("matrix", ["domain", "source", "beeper", "storage"]),
        {
            name: "only-matrix-uses-the-sdk",
            comment: "Keeps the Matrix library replaceable.",
            severity: "error",
            from: { path: "^src/", pathNot: "^src/matrix/" },
            to: { path: "matrix-js-sdk|matrix-sdk-crypto" },
        },
        {
            name: "only-ui-uses-react",
            severity: "error",
            from: { path: "^src/", pathNot: "^src/(ui/|main\\.tsx$)" },
            to: {
                path: "node_modules/(react|react-dom|react-error-boundary|zustand|@base-ui|@tanstack|lucide-react)/",
            },
        },
        {
            name: "load-on-demand",
            comment: "Sign-in must not pull in the inbox, and the inbox must not pull in optional tools.",
            severity: "error",
            from: { path: "^src/", pathNot: TESTS },
            to: {
                path: "^src/(ui/App\\.tsx|domain/contacts\\.ts)$|node_modules/(mediabunny|emojibase-data)/",
                dynamic: false,
                dependencyTypesNot: ["type-only"],
            },
        },
        {
            name: "sdk-loads-late",
            comment:
                "The saved chats must show before the Matrix library loads, so the start-up path only imports it on demand.",
            severity: "error",
            from: { path: "^src/(main\\.tsx|matrix/(app|saved|leftovers)\\.ts)$" },
            to: {
                path: "matrix-js-sdk|matrix-sdk-crypto|^src/matrix/",
                pathNot: "^src/matrix/(saved|leftovers|draftStore|snapshotWriter)\\.ts$",
                dynamic: false,
                dependencyTypesNot: ["type-only"],
            },
        },
        {
            name: "few-write-beyond-the-types",
            comment: "The raw client takes events that the library's types refuse, so few files may use it.",
            severity: "error",
            from: { path: "^src/matrix/", pathNot: "^src/matrix/(chatSettings|merges|pins|rooms|writer)\\.ts$" },
            to: { path: "^src/matrix/rawClient\\.ts$" },
        },
        {
            name: "few-open-the-vault",
            comment: "What is kept about the account goes through a store that says in which order it is written.",
            severity: "error",
            from: {
                path: "^src/matrix/",
                pathNot: `^src/matrix/(app|draftStore|leftovers|messageIndex|search\\.worker|session|syncStore)\\.ts$|${TESTS}`,
            },
            to: { path: "^src/storage/" },
        },
        { name: "no-cycles", severity: "error", from: {}, to: { circular: true } },
        {
            name: "no-orphans",
            severity: "error",
            from: { orphan: true, pathNot: "\\.(test|d)\\.ts$|^src/sw\\.ts$|^tests/docs\\.ts$|\\.config\\.ts$" },
            to: {},
        },
        {
            name: "no-undeclared-packages",
            severity: "error",
            from: {},
            to: { dependencyTypes: ["npm-no-pkg", "npm-unknown", "unknown"], pathNot: "^cloudflare:workers$" },
        },
        {
            name: "no-dev-packages-in-app",
            severity: "error",
            from: { path: "^src/", pathNot: "\\.test\\.ts$" },
            to: { dependencyTypes: ["npm-dev"], dependencyTypesNot: ["type-only"] },
        },
    ],
    options: {
        doNotFollow: { path: "node_modules" },
        tsPreCompilationDeps: true,
        tsConfig: { fileName: "tsconfig.json" },
        enhancedResolveOptions: { exportsFields: ["exports"], conditionNames: ["import", "types", "default"] },
    },
};
