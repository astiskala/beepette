import a11y from "eslint-plugin-jsx-a11y-x";
import jsdoc from "eslint-plugin-jsdoc";
import hooks from "eslint-plugin-react-hooks";
import refresh from "eslint-plugin-react-refresh";
import { defineConfig } from "eslint/config";
import ts from "typescript-eslint";

/** Module boundaries live in .dependency-cruiser.js, and layout belongs to Prettier. */
const NOT_HERE = [{ name: "fetch", message: "Go through src/matrix/guard.ts." }, "alert", "confirm", "prompt"];

export default defineConfig(
    { ignores: ["dist", "coverage", "test-results", "playwright-report"] },
    { linterOptions: { reportUnusedDisableDirectives: "error" } },
    {
        files: ["**/*.{ts,tsx}"],
        extends: [ts.configs.strictTypeChecked, ts.configs.stylisticTypeChecked],
        languageOptions: { parserOptions: { projectService: true } },
        rules: {
            "@typescript-eslint/consistent-type-imports": "error",
            "@typescript-eslint/switch-exhaustiveness-check": "error",
            "@typescript-eslint/no-confusing-void-expression": ["error", { ignoreArrowShorthand: true }],
            "@typescript-eslint/restrict-template-expressions": ["error", { allowNumber: true }],
            "@typescript-eslint/no-import-type-side-effects": "error",
            complexity: ["error", 20],
            eqeqeq: "error",
            "max-depth": ["error", 4],
            "max-lines": ["error", { max: 350, skipBlankLines: true, skipComments: true }],
            "no-console": "error",
            "no-param-reassign": "error",
        },
    },
    {
        files: ["src/**/*.{ts,tsx}"],
        extends: [hooks.configs.flat["recommended-latest"]],
        rules: {
            // Message text must never become HTML, and nothing may run as code.
            "no-restricted-syntax": [
                "error",
                {
                    selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
                    message: "Render message text as text.",
                },
                {
                    selector: "MemberExpression[property.name=/^(innerHTML|outerHTML|insertAdjacentHTML)$/]",
                    message: "Render message text as text.",
                },
            ],
            "no-eval": "error",
            "no-new-func": "error",
            "no-restricted-globals": ["error", ...NOT_HERE],
        },
    },
    {
        // Rules about messages and formats have to work, and be tested, without a page.
        files: ["src/{domain,source,beeper}/**/*.ts"],
        rules: {
            "no-restricted-globals": [
                "error",
                ...NOT_HERE,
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
        // Every function, method, class and shared shape says what it is for, in words its name doesn't already say.
        files: ["src/**/*.{ts,tsx}"],
        ignores: ["src/**/*.test.ts"],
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
                        "ExportNamedDeclaration > TSInterfaceDeclaration",
                        "ExportNamedDeclaration > TSTypeAliasDeclaration",
                    ],
                    enableFixer: false,
                    require: { ClassDeclaration: true, FunctionDeclaration: true, MethodDefinition: true },
                },
            ],
            "jsdoc/require-description": ["error", { contexts: ["any"] }],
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
        files: ["**/*.test.ts", "tests/**"],
        rules: { "@typescript-eslint/no-non-null-assertion": "off", "max-lines": "off" },
    },
);
