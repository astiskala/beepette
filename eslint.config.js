import comments from "@eslint-community/eslint-plugin-eslint-comments/configs";
import js from "@eslint/js";
import vitest from "@vitest/eslint-plugin";
import a11y from "eslint-plugin-jsx-a11y-x";
import jsdoc from "eslint-plugin-jsdoc";
import playwright from "eslint-plugin-playwright";
import hooks from "eslint-plugin-react-hooks";
import leaks from "eslint-plugin-react-web-api";
import refresh from "eslint-plugin-react-refresh";
import react from "eslint-plugin-react-x";
import regexp from "eslint-plugin-regexp";
import sonarjs from "eslint-plugin-sonarjs";
import unicorn from "eslint-plugin-unicorn";
import { defineConfig } from "eslint/config";
import ts from "typescript-eslint";

/** Module boundaries live in .dependency-cruiser.js, and layout belongs to Prettier. */
const NOT_HERE = [
    ...["fetch", "XMLHttpRequest", "WebSocket", "EventSource"].map((name) => ({
        name,
        message: "Go through src/matrix/guard.ts.",
    })),
    "alert",
    "confirm",
    "prompt",
    // The page has these too, so a forgotten or renamed variable would still compile.
    ...["close", "event", "find", "length", "name", "open", "parent", "print", "status", "stop", "top"].map((name) => ({
        name,
        message: "This is the window's own. Write window. in front if you mean it.",
    })),
];
/** The app's folders are type-checked beside its tests, so the compiler doesn't notice these. */
const NOT_IN_A_BROWSER = ["process", "Buffer", "global", "require", "module", "setImmediate", "__dirname"].map(
    (name) => ({ name, message: "Browsers don't have this." }),
);
const NO_HTML = [
    {
        selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
        message: "Render message text as text.",
    },
    {
        selector: "MemberExpression[property.name=/^(innerHTML|outerHTML|insertAdjacentHTML)$/]",
        message: "Render message text as text.",
    },
];

/** What only some files may do, because the rest of the app relies on it. docs/architecture.md says why. */
const RESERVED = [
    {
        files: ["src/matrix/guard.ts"],
        selector:
            "CallExpression[callee.property.name=/^(set|add|delete|clear)$/][callee.object.property.name=/^(sending|uploading|removing|setting|typing|starting|bridging|merging)$/]",
        message: "Use allowing() or during() from src/matrix/guard.ts, so that the permission always ends.",
    },
    {
        files: ["src/matrix/guard.ts", "src/ui/klipy.ts"],
        selector:
            "MemberExpression[object.name=/^(window|globalThis|self)$/][property.name=/^(fetch|XMLHttpRequest|WebSocket|EventSource)$/]",
        message: "Go through src/matrix/guard.ts.",
    },
    {
        files: ["src/ui/health.ts"],
        selector: "MemberExpression[property.name='sendBeacon']",
        message:
            "Only fault reports and optional feature counts may leave outside the request guard, through src/ui/health.ts.",
    },
    {
        files: [
            "bridgeCalls",
            "chatSettings",
            "media",
            "merges",
            "merging",
            "pins",
            "starting",
            "typing",
            "writer",
        ].map((name) => `src/matrix/${name}.ts`),
        selector:
            "CallExpression[callee.property.name=/^(send(Event|StateEvent|Message|TextMessage|Typing|Receipt|ReadReceipt|ToDevice)|setRoomReadMarkers|redactEvent|resendEvent|createRoom|joinRoom|invite|kick|ban|unban|leave|setRoomTag|deleteRoomTag|setRoomName|setRoomTopic|addPushRule|deletePushRule|setPushRule\\w*|setRoomAccountData|setAccountData\\w*|uploadContent|setDisplayName|setAvatarUrl|authedRequest)$/]",
        message: "Only the files that docs/architecture.md names may change anything at Beeper.",
    },
];
/** The files that may use the browser's own storage. Everything about the account goes in the vault, encrypted. */
const STORES = ["src/matrix/app.ts", "src/storage/vault.ts", "src/ui/Start.tsx", "src/ui/state.ts"];
const NOT_STORED = ["localStorage", "sessionStorage", "indexedDB"].map((name) => ({
    name,
    message: "Use src/storage/vault.ts, which encrypts what it saves.",
}));
/** Habits that compile, and go wrong later. */
const NO_TRAPS = [
    {
        selector:
            "CallExpression[callee.name='useSyncExternalStore'][arguments.0.type=/^(ArrowFunctionExpression|FunctionExpression)$/]",
        message: "Keep the subscription stable across renders. Use a module function or useCallback().",
    },
    {
        selector:
            "CallExpression[callee.name='useVirtualizer'] > ObjectExpression > Property[key.name='getItemKey'][value.type=/^(ArrowFunctionExpression|FunctionExpression)$/]",
        message: "Memoize getItemKey so the virtualizer can reuse row measurements.",
    },
    { selector: "TSAsExpression > TSNeverKeyword", message: "This turns the type check off." },
    {
        selector: "CallExpression[callee.name='useUi'][arguments.length=0]",
        message: "This draws the component again on every key pressed. Name what it reads, with useParts().",
    },
    {
        selector: "CallExpression[callee.property.name=/^(sort|reverse)$/]",
        message: "This changes a list that others may hold. Use toSorted() or toReversed().",
    },
];
/** The syntax rules for a file, without those that are there to reserve something for it. */
const syntaxFor = (file) => [
    "error",
    ...NO_HTML,
    ...NO_TRAPS,
    ...RESERVED.filter(({ files }) => !files.includes(file)).map(({ selector, message }) => ({ selector, message })),
];

export default defineConfig(
    { ignores: ["dist", "coverage", "test-results", "playwright-report"] },
    { linterOptions: { reportUnusedDisableDirectives: "error" } },
    js.configs.recommended,
    regexp.configs.recommended,
    comments.recommended,
    {
        rules: {
            "@eslint-community/eslint-comments/require-description": "error",
            "array-callback-return": "error",
            "default-case-last": "error",
            "default-param-last": "error",
            eqeqeq: "error",
            "guard-for-in": "error",
            "no-console": "error",
            "no-constructor-return": "error",
            "no-duplicate-imports": ["error", { allowSeparateTypeImports: true }],
            "no-extend-native": "error",
            "no-new": "error",
            "no-param-reassign": "error",
            "no-self-compare": "error",
            "no-sequences": "error",
            "no-template-curly-in-string": "error",
            "no-unreachable-loop": "error",
            "no-useless-rename": "error",
            "no-useless-return": "error",
            "object-shorthand": ["error", "properties"],
            "prefer-object-has-own": "error",
            // Anyone can write a message that makes a slow pattern freeze the page.
            "regexp/no-super-linear-move": "error",
        },
    },
    {
        // Mistakes that compile: work that is lost, checks that never differ, and calls that don't do what they say.
        plugins: { sonarjs, unicorn },
        rules: {
            "sonarjs/anchor-precedence": "error",
            "sonarjs/cognitive-complexity": ["error", 15],
            "sonarjs/index-of-compare-to-positive-number": "error",
            "sonarjs/no-all-duplicated-branches": "error",
            "sonarjs/no-collection-size-mischeck": "error",
            "sonarjs/no-element-overwrite": "error",
            "sonarjs/no-empty-collection": "error",
            "sonarjs/no-identical-functions": "error",
            "sonarjs/no-ignored-return": "error",
            "sonarjs/no-invariant-returns": "error",
            "sonarjs/no-unused-collection": "error",
            "sonarjs/reduce-initial-value": "error",
            "unicorn/no-array-fill-with-reference-type": "error",
            "unicorn/no-invalid-fetch-options": "error",
            "unicorn/no-invalid-remove-event-listener": "error",
            "unicorn/no-late-current-target-access": "error",
            "unicorn/no-single-promise-in-promise-methods": "error",
            "unicorn/no-thenable": "error",
            "unicorn/no-unsafe-buffer-conversion": "error",
            "unicorn/no-unsafe-string-replacement": "error",
            "unicorn/require-css-escape": "error",
        },
    },
    {
        // Usual ways to write what could be written in several. Prettier decides on everything about layout.
        plugins: { unicorn },
        rules: {
            "arrow-body-style": "error",
            curly: ["error", "multi-line"],
            "logical-assignment-operators": "error",
            "no-else-return": "error",
            "no-implicit-coercion": ["error", { boolean: false }],
            "no-lonely-if": "error",
            "no-multi-assign": "error",
            "no-nested-ternary": "error",
            "no-return-assign": "error",
            "no-undef-init": "error",
            "no-unneeded-ternary": "error",
            "no-useless-computed-key": "error",
            "no-useless-concat": "error",
            "one-var": ["error", "never"],
            "operator-assignment": "error",
            "prefer-exponentiation-operator": "error",
            "prefer-object-spread": "error",
            "prefer-template": "error",
            radix: "error",
            yoda: "error",
            "unicorn/error-message": "error",
            "unicorn/no-for-each": "error",
            "unicorn/no-useless-spread": "error",
            "unicorn/prefer-array-flat-map": "error",
            "unicorn/prefer-at": "error",
            "unicorn/prefer-date-now": "error",
            "unicorn/prefer-includes": "error",
            "unicorn/prefer-number-properties": "error",
            "unicorn/prefer-string-replace-all": "error",
            "unicorn/throw-new-error": "error",
        },
    },
    {
        // Ways to do the same with less work. The size of what is downloaded is checked in vite.config.ts.
        files: ["{src,monitor}/**/*.{ts,tsx}"],
        ignores: ["**/*.test.ts"],
        plugins: { unicorn },
        rules: {
            "unicorn/no-array-concat-in-loop": "error",
            "unicorn/no-array-sort-for-min-max": "error",
            "unicorn/prefer-array-find": "error",
            "unicorn/prefer-array-index-of": "error",
            "unicorn/prefer-array-some": "error",
            "unicorn/prefer-regexp-test": "error",
            "unicorn/prefer-split-limit": "error",
            "unicorn/require-passive-events": "error",
        },
    },
    {
        files: ["**/*.{ts,tsx}"],
        extends: [ts.configs.strictTypeChecked, ts.configs.stylisticTypeChecked],
        languageOptions: { parserOptions: { projectService: true } },
        rules: {
            "@typescript-eslint/consistent-type-imports": "error",
            "@typescript-eslint/switch-exhaustiveness-check": "error",
            "@typescript-eslint/no-confusing-void-expression": ["error", { ignoreArrowShorthand: true }],
            "@typescript-eslint/restrict-plus-operands": ["error", { allowNumberAndString: true }],
            "@typescript-eslint/restrict-template-expressions": ["error", { allowNumber: true }],
            "@typescript-eslint/no-import-type-side-effects": "error",
            complexity: ["error", 20],
            "max-depth": ["error", 4],
            "max-lines": ["error", { max: 350, skipBlankLines: true, skipComments: true }],
            "@typescript-eslint/no-shadow": "error",
            "@typescript-eslint/prefer-readonly": "error",
            "@typescript-eslint/require-array-sort-compare": "error",
        },
    },
    {
        files: ["src/**/*.{ts,tsx}"],
        extends: [hooks.configs.flat["recommended-latest"]],
        plugins: { leaks, react },
        rules: {
            // What is made again at every render draws everything below it again, or is thrown away.
            "react/no-nested-component-definitions": "error",
            "react/no-nested-lazy-component-declarations": "error",
            "react/no-unstable-context-value": "error",
            "react/no-unstable-default-props": "error",
            "react/use-memo": "error",
            "react/use-state": ["error", { enforceSetterName: false }],
            // What an effect starts has to end with the component.
            "leaks/no-leaked-event-listener": "error",
            "leaks/no-leaked-fetch": "error",
            "leaks/no-leaked-intersection-observer": "error",
            "leaks/no-leaked-interval": "error",
            "leaks/no-leaked-resize-observer": "error",
            "leaks/no-leaked-timeout": "error",
            // Message text must never become HTML, and nothing may run as code.
            "no-restricted-syntax": ["error", ...NO_HTML],
            "no-eval": "error",
            "no-new-func": "error",
            "no-restricted-globals": ["error", ...NOT_HERE],
        },
    },
    {
        files: ["src/*.{ts,tsx}", "src/{demo,matrix,storage,ui}/**/*.{ts,tsx}"],
        ignores: ["**/*.test.ts", "src/matrix/testing.ts"],
        rules: { "no-restricted-globals": ["error", ...NOT_HERE, ...NOT_IN_A_BROWSER, ...NOT_STORED] },
    },
    { files: STORES, rules: { "no-restricted-globals": ["error", ...NOT_HERE, ...NOT_IN_A_BROWSER] } },
    {
        // Rules about messages and formats have to work, and be tested, without a page.
        files: ["src/{domain,source,beeper}/**/*.ts"],
        rules: {
            "no-restricted-globals": [
                "error",
                ...NOT_HERE,
                ...NOT_IN_A_BROWSER,
                ...["window", "document", "navigator", "location", "localStorage", "sessionStorage", "indexedDB"].map(
                    (name) => ({ name, message: "This folder doesn't know the page it runs in." }),
                ),
            ],
        },
    },
    {
        files: ["src/**/*.tsx"],
        extends: [a11y.configs.strict, refresh.configs.vite],
        rules: {
            // Conditional markup counts as branches.
            complexity: ["error", 25],
            // Used only for the one field of a dialog or form the person just opened.
            "jsx-a11y-x/no-autofocus": "off",
            // A scrolling message list and a splitter must be reachable by keyboard.
            "jsx-a11y-x/no-noninteractive-tabindex": ["error", { roles: ["log", "separator"], tags: [] }],
            "jsx-a11y-x/no-noninteractive-element-interactions": [
                "error",
                { separator: ["onPointerDown"], handlers: ["onClick", "onKeyPress", "onKeyUp"] },
            ],
        },
    },
    {
        // Every function, method, class and shape says what it is for, in words its name doesn't already say. So does
        // everything a file exports. tests/comments.ts checks what these rules can't.
        files: ["**/*.{ts,tsx}"],
        ignores: ["**/*.test.ts", "**/*.spec.ts", "**/*.d.ts"],
        plugins: { jsdoc },
        settings: { jsdoc: { mode: "typescript" } },
        rules: {
            "jsdoc/require-jsdoc": [
                "error",
                {
                    checkConstructors: false,
                    contexts: [
                        ":matches(Program, ExportNamedDeclaration) > VariableDeclaration > VariableDeclarator > ArrowFunctionExpression",
                        "PropertyDefinition > ArrowFunctionExpression",
                        ":matches(Program, ExportNamedDeclaration) > TSInterfaceDeclaration",
                        ":matches(Program, ExportNamedDeclaration) > TSTypeAliasDeclaration",
                        "TSInterfaceBody > TSMethodSignature",
                        "ExportNamedDeclaration > VariableDeclaration:not(:has(> VariableDeclarator > ArrowFunctionExpression))",
                    ],
                    enableFixer: false,
                    require: { ClassDeclaration: true, FunctionDeclaration: true, MethodDefinition: true },
                },
            ],
            "jsdoc/require-description": ["error", { contexts: ["any"], exemptedBy: ["file"] }],
            "jsdoc/informative-docs": "error",
            "jsdoc/check-alignment": "error",
            "jsdoc/check-param-names": "error",
            "jsdoc/check-tag-names": "error",
            "jsdoc/empty-tags": "error",
            "jsdoc/no-bad-blocks": "error",
            "jsdoc/no-blank-blocks": "error",
            "jsdoc/no-types": "error",
        },
    },
    {
        files: ["src/**/*.{ts,tsx}"],
        ignores: ["src/**/*.test.ts", "src/matrix/testing.ts"],
        rules: { "no-restricted-syntax": syntaxFor(), "require-atomic-updates": "error" },
    },
    ...[...new Set(RESERVED.flatMap(({ files }) => files))].map((file) => ({
        files: [file],
        rules: { "no-restricted-syntax": syntaxFor(file) },
    })),
    {
        files: ["src/**/*.test.ts"],
        extends: [vitest.configs.recommended],
        rules: {
            "vitest/no-focused-tests": "error",
            // A test may make the component it needs, and draws it only for itself.
            "react/no-nested-component-definitions": "off",
            // It refuses a check that is started before the change it waits for and awaited after it.
            // no-floating-promises already catches one that nothing awaits.
            "vitest/valid-expect": "off",
        },
    },
    {
        files: ["tests/**/*.spec.ts"],
        extends: [playwright.configs["flat/recommended"]],
        rules: {
            // The tests for one kind of browser or for speed don't run in the others.
            "playwright/no-skipped-test": ["error", { allowConditional: true }],
            "playwright/expect-expect": ["error", { assertFunctionNames: ["until", "finds"] }],
            // Proving that nothing happens takes a wait, and some steps differ between browsers.
            "playwright/no-wait-for-timeout": "off",
            "playwright/no-conditional-in-test": "off",
            "playwright/consistent-spacing-between-blocks": "off",
            "playwright/prefer-hooks-in-order": "off",
        },
    },
    {
        // These run in Node's own test runner, which waits for every test, or write to a log on purpose.
        files: ["monitor/**/*.ts", ".github/**/*.ts", "tests/{architecture,comments,docs}.ts"],
        rules: {
            "no-console": "off",
            "@typescript-eslint/no-floating-promises": [
                "error",
                { allowForKnownSafeCalls: [{ from: "package", package: "node:test", name: ["test", "beforeEach"] }] },
            ],
        },
    },
    {
        files: ["**/*.test.ts", "tests/**/*.ts", "src/matrix/testing.ts"],
        // A function that a test hands to the page can't see the names around it.
        rules: {
            "@typescript-eslint/no-shadow": "off",
            "@typescript-eslint/no-non-null-assertion": "off",
            "max-lines": "off",
        },
    },
);
