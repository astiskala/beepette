# Instructions for coding agents

Follow [CONTRIBUTING.md](CONTRIBUTING.md), and read [docs/architecture.md](docs/architecture.md) first. Its rules under [Message integrity](docs/architecture.md#message-integrity) outrank every other goal.

## Never

- Sign in to a real account, or write to one, without its owner's approval for that specific action. Use the demo or the local Matrix server.
- Invent a Beeper endpoint, event type or field. Sources and evidence go in [docs/protocol.md](docs/protocol.md).
- Get around a limit of the person's Beeper plan, or offer what the free plan lacks. When a limit can't be read, assume the lowest. Reminders and snoozes are read-only. Labels can't be made, renamed or deleted, only the chats in them changed.
- Write your own message encryption. Use matrix-js-sdk.
- Insert message HTML into the page, load a remote address from a message, or open a received file in the page. Formatted messages go through `src/matrix/html.ts`.
- Log message text, names, ids or tokens, or put real ones in the repository.
- Weaken a test, `.dependency-cruiser.js`, the lint rules or `src/matrix/guard.ts` to make a change pass.

## Always

- Add a source, a test and a [Permitted requests](docs/protocol.md#permitted-requests) row for each new request in `src/matrix/guard.ts`.
- Update the comment and the document that describe what you change. Correct or shorten existing text before adding more.
- Run the [checks](CONTRIBUTING.md#checks) that fit the change, and report failures as they are.

## Documentation

Record only consequential, enduring decisions, in the [document that owns the subject](CONTRIBUTING.md#documentation). Don't add decision logs, review reports, plans, progress notes, test results or dated observations.
