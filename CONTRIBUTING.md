# Contributing

Bug reports, fixes and documentation improvements are welcome. Please open an issue before a large change, so we can agree on the approach.

## Setup

You need Node.js 24.15 or a later 24 release, or 26 and newer; [.nvmrc](.nvmrc) names the version that development and CI use. You also need [pnpm](https://pnpm.io/installation), which switches to the version that `package.json` names. The Matrix tests also need Python 3.11 or newer.

```sh
pnpm install
pnpm run dev
```

Work in the demo at <http://127.0.0.1:5180/?demo>, which needs no account. `pnpm run dev` leaves out the content security policy, so use `pnpm start` for your own account.

Read [docs/architecture.md](docs/architecture.md) before changing how messages are sent, stored or routed.

## Checks

```sh
pnpm run check           # formatting, types, lint, module boundaries, unused code, docs, comments and unit tests
pnpm run test:browser    # the built demo in Chrome, with accessibility checks
pnpm run test:matrix     # sending, sync and encryption against a local Matrix server
```

Run the first two for every change, and the third for anything that sends, writes, stores or syncs. CI runs all of them, and the browser and Matrix tests in Firefox and WebKit too. It also checks the workflows, new packages and the monitoring Worker's bundle.

| Command                         | Use                                                                          |
| ------------------------------- | ---------------------------------------------------------------------------- |
| `pnpm run format`               | Fix the formatting                                                           |
| `pnpm run test:coverage`        | Unit tests with coverage thresholds                                          |
| `pnpm run test:browsers`        | Browser tests in Chrome, Firefox and WebKit                                  |
| `pnpm run test:matrix:browsers` | Matrix tests in all three                                                    |
| `pnpm run test:speed`           | [Performance budgets](docs/architecture.md#performance), on an idle computer |

The tests build the app and start their own servers on free ports, so `pnpm start` can stay open. The first Matrix run downloads Synapse.

Chrome tests use your installed Chrome; set `CHROME_PATH` for another copy. For the other browsers, run `pnpm exec playwright install firefox webkit` once.

## Code

- Add a test for each rule you add or fix.
- Files that Node runs itself, in `monitor`, `.github` and three in `tests`, are TypeScript without a build step, so they can't use syntax that needs compiling, such as enums.
- Fix the design rather than disabling a boundary or lint rule. If an exception is right, give the reason after `--` in the comment that makes it; lint asks for one.
- When a mistake could come back, stop it with a lint or import rule where one can tell, and add code that breaks the rule to `tests/architecture.ts`.
- Keep functions small and types strict. Interface text uses plain words and sentence case.
- Prefer a maintained library over new code when it does the whole job.
- Lint asks for a `/** */` comment on functions, classes, types and exports, and `pnpm run docs` on constants that hold a bare number or a pattern. Say the purpose first, then the contract and constraints, with the unit of a number. Leave out what the name or code already says. Inside a function, comment only on reasons the code can't show.
- A file that exports several things, or none, begins with `/** @file */` and what its parts are together.
- Put names from the code in backticks. `pnpm run docs` fails if such a name, or a file or heading that a comment points to, no longer exists. It can't tell whether a comment is true, so read those around each change.

## Beeper formats and requests

Much of what Beeper adds to Matrix is undocumented, and a wrong guess can affect someone's real chats.

- Never invent an endpoint, event type or field. Add its source, and how far it has been checked, to [docs/protocol.md](docs/protocol.md). `pnpm run docs` fails if the code uses a Beeper field that isn't listed there.
- A new request needs a rule in `src/matrix/guard.ts`, a test, and a row under [Permitted requests](docs/protocol.md#permitted-requests).
- Build only what Beeper's free plan includes, and never get around a plan limit.
- Don't contribute code taken from Beeper's apps, or derived from reverse-engineering them.

## Documentation

Each subject has one home. Link to it instead of repeating it.

| Subject                                           | Home                                         |
| ------------------------------------------------- | -------------------------------------------- |
| What Beepette is, how to run it, its limitations  | [README.md](README.md)                       |
| Trust, privacy and stored data                    | [SECURITY.md](SECURITY.md)                   |
| Hosting your own copy                             | [docs/self-hosting.md](docs/self-hosting.md) |
| Modules, data flow and lasting design constraints | [docs/architecture.md](docs/architecture.md) |
| Beeper formats, requests, sources and evidence    | [docs/protocol.md](docs/protocol.md)         |

Document a decision only if it lasts and a future contributor would otherwise undo it or have to rediscover it. Write it as a present-tense constraint with its reason. Routine changes, library updates, test runs, reviews and plans belong in commits, issues and pull requests, not in the repository.

## Production versions

The publish job reserves a stable `vMAJOR.MINOR.PATCH` tag for each new production revision before uploading it. A retry keeps the tag, including after a partial deployment. The highest change since the previous tag wins. Use `feat:` or `feat(scope):` for a minor release and `type!:` or a `BREAKING CHANGE:` footer for a major release. Other changes increment the patch. The build updates the package version in CI so the settings show the deployed version without a follow-up commit.

## Pull requests

- Keep a pull request to one subject. Say what changed, why, and which checks you ran.
- Use invented names and messages in tests, screenshots and issues. Never include a token, recovery key, room id or real message.
- Name the origin of adapted code and check that its licence is compatible.
- You are responsible for what you submit, including anything written with AI tools.

By contributing, you agree to license your work under AGPL-3.0.
