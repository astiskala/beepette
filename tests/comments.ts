/**
 * @file Checks the comments in the code: that a file with several parts says what they are together, that numbers and
 * patterns are explained, and that what comments name still exists. The rules in eslint.config.js ask for the comments themselves.
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import test from "node:test";
import ts from "typescript";

const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard"], { encoding: "utf8" })
    .trim()
    .split("\n")
    .filter((f) => existsSync(f));
const names = new Set(files.map((f) => basename(f)));

/** A file of code, taken apart into its comments and the words of everything else. */
interface Source {
    tree: ts.SourceFile;
    comments: string[];
    words: Set<string>;
}

/** The words in a text that could be names. */
const wordsIn = (text: string): string[] => text.match(/\w+/g) ?? [];

/** Joins the lines of a comment, without the star that each can start with. */
const onOneLine = (comment: string): string =>
    comment
        .split("\n")
        .map((line, i) => (i ? line.trim().replace(/^\*(?!\/) ?/, "") : line.trimEnd()))
        .join(" ");

/** Takes a file of code apart. The compiler tells comments from strings and markup that only look like them. */
function take(name: string, text: string): Source {
    const tree = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);
    const found = new Map<number, number>();
    const markup: ts.Node[] = [];
    const visit = (node: ts.Node): void => {
        if (ts.isJsxText(node)) markup.push(node);
        else if (node.getChildCount(tree) === 0) {
            for (const at of [
                ...(ts.getLeadingCommentRanges(text, node.pos) ?? []),
                ...(ts.getTrailingCommentRanges(text, node.end) ?? []),
            ]) {
                found.set(at.pos, at.end);
            }
        }
        for (const child of node.getChildren(tree)) if (!ts.isJSDoc(child)) visit(child);
    };
    visit(tree);
    // The words of a page can look like a comment to the tag before them.
    const ranges = [...found]
        .filter(([at]) => !markup.some((m) => m.pos <= at && at < m.end))
        .sort(([a], [b]) => a - b);
    let code = "";
    let from = 0;
    for (const [start, end] of ranges) {
        code += `${text.slice(from, start)} `;
        from = end;
    }
    return {
        tree,
        // A name or a sentence can go on in the next line.
        comments: ranges.map(([start, end]) => onOneLine(text.slice(start, end))),
        words: new Set(wordsIn(code + text.slice(from))),
    };
}

/** How many things a file exports. */
function exportsOf({ statements }: ts.SourceFile): number {
    const count = (s: ts.Statement): number => {
        if (ts.isExportAssignment(s)) return 1;
        if (ts.isExportDeclaration(s)) {
            return s.exportClause && ts.isNamedExports(s.exportClause) ? s.exportClause.elements.length : 1;
        }
        const isExported =
            ts.canHaveModifiers(s) && ts.getModifiers(s)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
        if (!isExported) return 0;
        return ts.isVariableStatement(s) ? s.declarationList.declarations.length : 1;
    };
    return statements.reduce((sum, s) => sum + count(s), 0);
}

/** Whether a file has to begin with an overview, and doesn't. A single export says it all in its own comment. */
const lacksOverview = ({ tree }: Source): boolean =>
    exportsOf(tree) !== 1 && !/^\/\*\*\s+(?:\* )?@file /.test(tree.text);

/** Whether a value is only numbers or a pattern, which say nothing of their unit or their reason. */
const isBare = (value: ts.Expression): boolean =>
    ts.isBinaryExpression(value)
        ? isBare(value.left) && isBare(value.right)
        : ts.isNumericLiteral(value) || ts.isRegularExpressionLiteral(value);

/** The constants at the top level of a file that hold a bare value and have no comment of their own. */
const unexplained = ({ tree }: Source): string[] =>
    tree.statements
        .filter((s) => ts.isVariableStatement(s))
        .filter((s) => !ts.getJSDocCommentsAndTags(s).length)
        .flatMap((s) => [...s.declarationList.declarations])
        .filter(({ initializer }) => initializer && isBare(initializer))
        .map(({ name }) => name.getText(tree));

/** The project's files that comments name and that don't exist. A bare name can be in any folder. */
const missingFiles = ({ comments }: Source): string[] =>
    comments
        .flatMap((c) => c.replaceAll(/https?:\/\/\S+/g, "").match(/[\w./-]+/g) ?? [])
        .flatMap((path) => /^.*\w\.(?:tsx?|m?js|css|md|json|ya?ml|toml|sh)\b/.exec(path)?.[0] ?? [])
        .filter((path) => !(path.includes("/") ? files.includes(path) : names.has(path)));

/** The headings that comments quote from a document, as in "Permitted requests" in docs/protocol.md, and that it lacks. */
const missingHeadings = ({ comments }: Source): string[] =>
    comments.flatMap((c) =>
        [...c.matchAll(/"([^"]+)" in (docs\/[\w-]+\.md)/g)].flatMap(([quote, heading, doc = ""]) =>
            existsSync(doc) && new RegExp(`^#+ ${heading}$`, "m").test(readFileSync(doc, "utf8")) ? [] : [quote],
        ),
    );

/**
 * The names in backticks that the code no longer has. A name of one word has to be in the same file, as it means a
 * parameter or something else close by. One of several parts, such as `data-swipe`, can be anywhere in the project.
 */
const missingNames = ({ comments, words }: Source, project: Set<string>, documented: Set<string>): string[] =>
    comments
        .flatMap((c) => [...c.matchAll(/`([^`]+)`/g)].map(([, name = ""]) => name))
        .filter((name) => !documented.has(name))
        .filter((name) =>
            wordsIn(name).some((word) => /^\D/.test(word) && !words.has(word) && !(name !== word && project.has(word))),
        );

const code = new Map(
    files.filter((f) => /\.tsx?$/.test(f)).map((f): [string, Source] => [f, take(f, readFileSync(f, "utf8"))]),
);
/** Whether a file holds only tests. */
const isTest = (file: string) => /\.(?:test|spec)\.tsx?$/.test(file);
/** Every word in the project's code and styles. */
const project = new Set([
    ...[...code.values()].flatMap(({ words }) => [...words]),
    ...files.filter((f) => f.endsWith(".css")).flatMap((f) => wordsIn(readFileSync(f, "utf8"))),
]);
/** Names from other projects, which docs/protocol.md gives the source of. */
const documented = new Set(
    [...readFileSync("docs/protocol.md", "utf8").matchAll(/`([^`\n]+)`/g)].map(([, name = ""]) => name),
);
/** What a check finds in each file, with the file's name in front. */
const across = (find: (source: Source) => string[]): string[] =>
    [...code].flatMap(([file, source]) => find(source).map((what) => `${file}: ${what}`));

test("a file with several exports, or none, begins with an overview", () => {
    const lacking = [...code].filter(([file, source]) => !isTest(file) && lacksOverview(source));
    assert.deepEqual(
        lacking.map(([file]) => file),
        [],
        "Begin these files with /** @file What their parts are together. */",
    );
});

test("a constant that holds a bare number or a pattern says what it is", () => {
    assert.deepEqual(
        across(unexplained).filter((found) => !isTest(found.split(":")[0] ?? "")),
        [],
    );
});

test("comments name files that exist", () => {
    assert.deepEqual(across(missingFiles), []);
});

test("comments quote headings that exist", () => {
    assert.deepEqual(across(missingHeadings), []);
});

test("names in backticks are in the code", () => {
    assert.deepEqual(
        across((source) => missingNames(source, project, documented)),
        [],
    );
});

test("these checks notice what is wrong", () => {
    const wrong = take(
        "wrong.tsx",
        [
            "/** Opens `door` and `the.window`, see gone.ts and docs/gone.md. */",
            "export const open = (gate: string) => gate + `door`; // `gate`, `gone`",
            '/* The rules are under "No such',
            ' * heading" in docs/protocol.md. */',
            "export const Text = () => <p>// `markup` is not a comment</p>;",
        ].join("\n"),
    );
    assert.ok(lacksOverview(wrong));
    assert.deepEqual(missingFiles(wrong), ["gone.ts", "docs/gone.md"]);
    assert.deepEqual(missingHeadings(wrong), ['"No such heading" in docs/protocol.md']);
    assert.deepEqual(missingNames(wrong, new Set(["the"]), new Set()), ["the.window", "gone"]);
    assert.deepEqual(
        unexplained(
            take("wrong.ts", "const A = 40;\nconst B = 5 * 60;\nconst C = /x/;\n/** Seconds. */\nconst D = 1;"),
        ),
        ["A", "B", "C"],
    );
    assert.ok(!lacksOverview(take("right.ts", "/** @file What these are. */\nexport const a = 1, b = 2;")));
    assert.ok(!lacksOverview(take("right.ts", "/** What this is. */\nexport const a = 1;")));
});
