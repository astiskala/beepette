# Architecture

Beepette is a static web page. The browser talks directly to Beeper's Matrix server, so there is no Beepette server to run or trust, and messages and keys stay on the person's device.

It is built on matrix-js-sdk with its Rust encryption. The interface is its own, because existing Matrix clients aren't shaped for a dense inbox with merged chats.

## Modules

| Folder        | Job                                                                                                                                         | May import              |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `src/domain`  | Rules for the inbox, send routes, the outbox, search, Activity, threads, connection health, formatting and files. No React, Matrix or page. | nothing else            |
| `src/source`  | The interface between messaging and the screen                                                                                              | `domain`                |
| `src/beeper`  | Pure functions that read and write Beeper's event formats                                                                                   | `domain`                |
| `src/storage` | Encrypted storage in the browser                                                                                                            | nothing else            |
| `src/matrix`  | The live source: sign-in, sync, sending. The only user of matrix-js-sdk                                                                     | all but `ui` and `demo` |
| `src/demo`    | A source with invented chats, for design work and tests                                                                                     | `domain`, `source`      |
| `src/ui`      | The screen. Works with any source                                                                                                           | `domain`, `source`      |

`.dependency-cruiser.js` enforces these boundaries, and a new folder needs a rule there and a row here. It also forbids import cycles, Node modules in the app, and loading the Matrix library before the saved chats are on screen. The app never imports from `monitor`, `.github` or `tests`, and monitoring and release scripts never import the app, so that they work whatever state it is in.

The Matrix library's types only know events in the Matrix specification. `src/matrix/rawClient.ts` is the one place that gets around that, and names each of Beeper's events that the app may read or write through it.

Some things are reserved for a few files within a folder, so that a new feature can't get around them by accident. `eslint.config.js` and `.dependency-cruiser.js` list those files, and `pnpm run architecture` tries the rules on code that breaks them.

- Requests leave through `src/matrix/guard.ts`. The exceptions are fault reports, optional feature counts, the service worker and GIF search in `src/ui/klipy.ts`.
- What the guard lets through is announced with its `allowing` or `during`, which always withdraw the permission again.
- Only the files that send or change something may call the library's methods for that, or use `rawClient.ts`.
- Only the stores open the vault, and only the page's settings and notes for the next start use the browser's plain storage.

`main.tsx` picks the live or demo entry point. `src/matrix/app.ts` owns the account and the page's lifecycle, `src/matrix/session.ts` the connection, and `src/matrix/source.ts` puts the live source together from smaller parts. `src/sw.ts` is a service worker that caches only the app's own files, and never handles a request to Beeper or anything from an account.

GitHub publishes beepette.app and its monitoring Worker from `main` once every [check](../.github/workflows/check.yml) passes. A fork publishes nothing, even with its own Cloudflare account set up. Wrangler has a lockfile of its own in `deploy`, because it runs with the key to the live site, and no other job or contributor needs it.

The hosted build opts into fault reporting with `BEEPETTE_MONITORING=1`. The separate [monitoring Worker](../monitor/worker.ts) handles only `/_reports/*`. It accepts fixed fault codes and reduces browser policy reports to categories before logging. Anyone can forge a report, because a public page can't hold a secret, so alerts call them unverified. A report counts only if the site has served its build. A new build or a growing count alerts again, and the Worker's own site check is reported apart, so that forged reports are less able to hide a fault. Blocked inline styles, which browser extensions often cause, are logged individually without triggering alerts. Application reports and browser policy reports have separate rate limits so a burst of blocked styles cannot silence a storage failure. A single startup, import, encryption, storage or render failure can be the only warning from an affected installation and triggers an alert immediately.

For `connect-src/homeserver`, compare `connection` and `policy` in Workers Logs by build and browser. A policy marked `unlisted` lacks the exact HTTPS homeserver in its reported connect sources. Check the served headers and page together. For `unexpected-origin`, check the scheme and port in the code that builds requests. Browsers can strip the path, so `origin-only` cannot identify an operation. Neither a report nor a successful site check establishes whether sync works.

A Durable Object groups failures. Its alarm raises a Workers Issue outside the visitor request. For both Workers, Cloudflare Notifications emails the maintainer on the first occurrence and after an hour of inactivity. For a single report, filter Cloudflare Traces by the response Ray ID to follow routing, rate limiting and storage. No app action waits for monitoring.

Every five minutes the monitoring Worker checks the homepage, its security policy and the entry bundle, and two failures in a row raise an alert. `/_reports/health` answers 204 while those checks run and pass, and 503 after a confirmed outage or 15 minutes without a check. Nothing requests it automatically, so nothing warns if Cloudflare stops running the monitor.

## Feature counts

On beepette.app, **Help improve Beepette** is on by default, unless the browser sends Global Privacy Control. A visitor can turn it off before signing in or under **Settings → Data and privacy**. Collection runs only with the signed-in inbox mounted. The page sends a bounded batch to `/_reports/usage` once a minute when there is activity and when hidden. While offline, counts wait in memory. It drops unsent counts on withdrawal, unmount or a change of UTC day. The Worker rate limits these separately, accepts only fixed counters and adds them to the SQLite-backed `Usage` object named `production`. Its alarm keeps 90 UTC days including today.

In [Durable Objects Data Studio](https://developers.cloudflare.com/durable-objects/observability/data-studio/), open that object under `beepette-monitor`. For the last seven complete UTC days:

```sql
WITH totals AS (
    SELECT feature, sum(uses) AS uses, sum(reach) AS reach
    FROM usage
    WHERE day BETWEEN unixepoch('now') / 86400 - 7 AND unixepoch('now') / 86400 - 1
    GROUP BY feature
)
SELECT feature, uses, reach,
       round(100.0 * reach / (SELECT reach FROM totals WHERE feature = 'active'), 1) AS percent
FROM totals WHERE feature <> 'active' ORDER BY reach DESC;
```

Reach counts each loaded page once per feature per UTC day. A page is active when a chat is selected or a measured feature is used. Reloads count again. Most counters measure opening a view or picker, including Archive, Merge and Forward. Search and choosing a result are separate. Theme and density count changes. Use these figures as estimates among participating pages. Lost batches and forged submissions can skew both totals and percentages.

## Message integrity

These rules come before every other goal, because a message that goes to the wrong person can't be called back.

1. A message is fixed to one chat when it is sent. Changing the route later never moves it.
2. In a merged chat, a reply goes to the network of the message it answers. Otherwise the person's choice wins, then the usual route described below. If the right network can't be determined, Beepette asks.
3. While something is written, attached or recorded, new activity never changes where it goes.
4. A chat with no network, or with conflicting ones, can be read but not written to, and the reason is shown. Another network is never a stand-in. A chat between Matrix accounts, such as two people on Beeper, counts as on Beeper itself, but only if nothing in it points to a bridge (`isNative` in `src/matrix/rooms.ts`).
5. Waiting, sending, held by Beeper, sent, delivered, failed and "can't tell" are separate states.
6. A message that can't be decrypted is shown as such, never left out.
7. An action that the network doesn't declare isn't offered, because the bridge would drop it after it was sent.
8. A chat that is encrypted never gets an unencrypted message or file. A request to delete the whole chat goes unencrypted, and holds nothing from it (`requestDeletion` in `src/matrix/writer.ts`).

`src/domain/route.ts` holds rules 2 and 4. The usual route [follows Beeper's own apps](https://help.beeper.com/en_US/beeper-plus/merge-chats-getting-started-guide): the network of the newest message, or the person's default once 30 minutes have passed since their own last message. It counts as undetermined when a member's newest message is unknown or dated more than five minutes ahead, or when two networks tie.

## Sending

Messages, edits, files and polls go through `src/domain/outbox.ts`:

1. The message gets its chat, account and transaction id once, and is saved before it can leave.
2. Each chat sends one message at a time, in order.
3. If the answer is lost, the message becomes "can't tell" and holds back the ones after it. It is settled if it turns up in the chat. Otherwise the person decides. It is never repeated automatically, because whether Beeper drops a repeated transaction id is unconfirmed.
4. After a reload, nothing goes out by itself.
5. A message stopped by a lost connection before its request left goes out once the connection is back.
6. A message that may have arrived once stays "can't tell" if a later try fails, even when that try didn't leave.

`src/domain/standing.ts` holds what each state is called, what it means and which steps are safe. The chat, the message window, the Outbox and Troubleshooting all take their words from it, so a new state or cause belongs there. It names a cause only if the queue or the network's bridge reported one.

The Outbox view only reads: `src/matrix/unsent.ts` lists what is queued, in every chat, and what Beeper has but the network turned down or hasn't confirmed. Its buttons are those of the chat. A few limits keep it truthful:

- Only a queued message can be tried again. One that Beeper has would become a second message.
- A network's silence counts as "held" only after a minute, for a message sent from this browser, in a chat whose network confirmed another. Many networks never report, and messages from a network's own app get no report.
- A message the network turned down is listed until the person writes in that chat again, or for a week.
- The list isn't saved with the chat list, because the queue has its own storage and a second copy could show a message that has been settled.

The SDK's own retries are off, so that the outbox alone decides. The request guard lets a message through only for the chat and id that the outbox announced, and checks again as it leaves whether the network, account and encryption are still what they were.

A file is uploaded once, and its address saved with the message. One that was uploaded unencrypted never goes into a chat that has since become encrypted.

Reactions, votes and deletions are sent directly. They are safe to repeat, so a failure only restores the old state and says so.

Forwarding fills the other chat's composer instead of sending. Every rule for ordinary messages then applies, and nothing goes to another chat unseen. A disappearing message can't be forwarded.

## Connection health

`src/domain/health.ts` turns what the app already knows into one condition for each area. It asks Beeper nothing, and an area that nothing is known about is shown as unknown rather than working. It has no area for the network accounts, because no format that Beepette may use says whether one is still connected. None of the actions it offers sends, resets or deletes anything.

## Changing chats

Changes show at once and are written in order. If one fails, only that one is taken back on the screen. A change made of several requests isn't rolled back when a later one fails; the person is told that only part of it was saved. A change that Beeper accepted but that hasn't come back in a sync is reported as that, neither done nor failed.

- **Merged chats** are Matrix rooms that list their members and hold no messages. The current records are fetched before each change, unknown fields are kept, and an unfamiliar form is left alone, since a wrong guess could break the chat in every Beeper app. Splitting leaves only the merged room.
- **Pin order** is one record shared by every Beeper app. Beepette starts from the newest version and moves only the pins on screen.
- **Group changes** need both the network's support and the person's rights, checked again as the request leaves. The bridge confirms or reverts them.
- **New chats and groups** are offered only where the network's bridge says it takes them, and go to one named login, so that nothing starts from the wrong account. A group is asked for once. When the answer is lost the person is told that it may exist, since asking again could make a second one and notify everyone twice.
- **Deleting a chat** asks the bridge. Leaving the Matrix room instead would leave the person in the group on the network.

Archiving moves the focus to the next chat without opening it, because opening marks it as read and the other person may see that. For the same reason, archiving leaves a chat unread unless the person turned that setting on.

Archiving on reply waits until the network has the message, so that one that fails stays in sight. It doesn't happen if the person is already writing more, or someone has answered.

## Timeline and search

Activity and the Outbox can list several messages from one conversation. Only the message marked in the timeline is current in those lists, by both chat and message id. Restoring a scroll position selects no message.

Within one chat, the server's order holds, whatever the clocks say. A merged timeline starts at the point that every member has loaded to. Otherwise it would look complete while messages from one network were missing.

`src/matrix/history.ts` loads older messages instead of the SDK's `scrollback`. When a long gap restarts a chat's timeline, `scrollback` can add a page that belonged to the old one, and the messages in the gap are then never requested. Going to a message or a date loads the same pages, one after another, so what is loaded never has holes. For a date it pauses after 50 of them and asks whether to go on.

A thread is a view of messages that also stay in the chat, so nothing depends on finding its start. It is made from what is loaded of its chat, without a request of its own. That never has holes, so a thread is complete once its first message is there, and until then the view says that replies may be missing. Its composer names the network it sends to, which is always that of the chat the thread is in, and its draft is kept apart from the chat's.

A bridge that doesn't know the first message of a thread puts the reply in the chat itself, where more people may see it. So a reply leaves only while that message is loaded, not deleted, and confirmed by the network if it was sent from here. `src/matrix/policy.ts` checks this when the reply is written and again as it leaves.

Activity lists threads from the search index, which also keeps the id of the thread a message is in (`src/domain/threadList.ts`). A thread is named by its chat and its first message together. The number of replies counts as complete only if everything since the first message was read and can be decrypted. Chats that were indexed before the index kept threads aren't read again by themselves, because that would take requests only for this. Activity says so, and a rebuild adds their threads.

Beeper's server can't search encrypted messages, so a worker keeps an encrypted index of what this browser has read. For filters it also keeps who sent a message and what it holds, so a photo without a caption can be found. Operators such as `has:image` (`src/domain/query.ts`) are read in the page and become the same filter, so the index knows only words, phrases and that filter. Edits replace and deletions remove what it holds. A disappearing message is indexed only while its end is known and still to come. Search results and Activity on screen follow the index (`src/ui/useIndexed.ts`), and hide a disappearing message at its time without waiting for the index to answer. Results always say how far back they reach, and how many messages couldn't be read.

Activity (`src/domain/activity.ts`) comes from the same index, which also keeps whether a message names the person and which message it answers. A mention counts only if the message links to the person or lists them in `m.mentions`, because names in a text aren't unique. Apps also list whoever a reply answers, so being listed on a reply to the person's own message doesn't count as a mention. Whether a reply is to the person is worked out when Activity is shown, as the older message may be read later. Chats that were indexed before this was kept are read again once, in the way a rebuild does it. A message is only marked as new if it is known to be unread (`src/matrix/unread.ts`): it comes after the read position in the server's order. If that position isn't loaded, only as many of the newest events count as the server says are unread. The index alone can't tell, since it misses messages that can't be decrypted.

Rebuilding the index goes chat by chat. What is kept of a chat is dropped only once the server has answered for it, and the date of its oldest message is saved with it as a goal until it is met, so a rebuild goes on after a reload or a lost connection. A cleared index stays empty until the person asks for it again. Otherwise the next start would fill it.

## Start-up and storage

1. The page claims a browser lock, because two tabs must not share encryption keys. A second tab can ask the first to save and step aside. A page kept frozen for the Back button gives up the lock too.
2. The saved chat list shows before the Matrix library loads. In a new browser there is none, and the page says that the first chats are on their way.
3. The library loads its saved sync, then catches up.
4. Chats that the first sync left empty get their newest message looked up in the background.

A new browser is verified by comparing emojis with another device or with the recovery key. Both sign it with the account's existing identity, and neither creates or replaces keys. Being verified allows sending. Reading older messages also takes the key to the account's backup, which the other device may not pass on. The two are therefore tracked apart (`src/matrix/backupKey.ts`), and a verified browser without that key asks for the recovery key.

`src/storage/vault.ts` encrypts everything it saves; [SECURITY.md](../SECURITY.md#data-stored-in-the-browser) describes the keys. These constraints keep the data consistent:

- The sync is split over a fixed 64 records. Changed records and the sync position are written in one transaction, so they never disagree.
- Drafts and the chat list have ordered writers of their own, so an older save never overwrites a newer one. A sent draft is erased only once its message is safe in the outbox.
- Safari closes the storage of pages in the background. The vault reopens its own, but the encryption library can't. With an account running, the page stops receiving, saves and reloads, because carrying on could lose keys.
- Signing out first stops everything that could still write, then tells the server and erases the databases.
- When Beeper ends the session, because the device was removed or its access expired, the page stops, writes down what the person hasn't sent (`src/matrix/leftovers.ts`), deletes every other record and reloads. Nothing is deleted until that list is saved. A page that closes halfway finishes the next time it opens. The encryption library's database stays until the person signs in again.
- A saved account is bound to the homeserver it signed in to, so its token never goes to another one.

When a chat is merged or a merged chat is split, here or in another of Beeper's apps, its draft goes along and keeps the network it was written for (`src/ui/draftMoves.ts`).

Discarding a draft never changes which network the person picked for a merged chat. Drafts are not synced, because Beeper encrypts its own ([MSC4483](https://github.com/matrix-org/matrix-spec-proposals/pull/4483)) with a key that only the recovery key opens, and Beepette doesn't keep that.

## Files

- **Receiving:** files are fetched with the session, decrypted and kept in memory only. Anything that loads by itself is counted as it arrives and stopped at 15 MB, since stated sizes can be wrong or missing. Profile pictures are redrawn at 128 pixels and saved encrypted, because Beeper's server only returns the full size.
- **Sending:** `src/domain/photo.ts` removes locations without moving anything inside the file, unless the format describes how. [SECURITY.md](../SECURITY.md#files-you-send) lists what it covers.
- **Voice messages** become Ogg Opus, the only form that some bridges accept.

## Interface

- Anything that covers the chat is a native modal dialog, so that nobody can type into or send from something they can't see. Menus in it open inside it, because the browser blocks everything outside.
- `src/ui/layout.ts` alone decides what sits side by side. The chat keeps at least 360 pixels, so that its name and the sending account stay readable.
- Whatever takes time shows a turning sign where its result will be (`Spinner` and `Waiting` in `src/ui/Waiting.tsx`), but only after a moment (`useLate`, `.late`), because a sign that flashes makes the app feel slower. While Beepette catches up, the open chat says so, and no list claims to be empty. The messages that arrive then get the "New messages" line, because the person may already be reading.
- What arrives late, or changes with each key, never changes the size of what holds it. Dialogs with a list to pick from have a fixed height, a busy button is as wide as an idle one (`Label` in `src/ui/Waiting.tsx`), and who is typing shows in room that is always there. Otherwise something moves just as the person presses it.
- Movement is short, never holds up what the person does next, and is off for those who ask for less of it.
- Message actions centre on the bubble and the avatar sits at its lower edge, so wrapping names, reactions and receipts cannot shift either.
- `src/ui/chatActions.ts` lists what can be done to a chat, for menus, the palette and shortcuts alike. `src/ui/outgoing.ts` builds the messages and the notes that describe them from the same rules, so that they can't disagree.
- Changing several chats (`src/ui/bulk.ts`) makes the same change to each that its own menu would, a few at a time, because Beeper has no request for several. Only chats that the open list shows can be picked. One that receives something new while it waits its turn is neither archived nor marked as read.
- What is made for fingers depends on the main way of pointing (`src/ui/touch.ts` and the `touch` and `phone` variants in `app.css`), never on the width alone. A small window on a computer keeps its layout.
- A swipe is only a shortcut. Everything it does is also in the menu that a long press opens, because nothing on screen gives a swipe away.
- By touch, Back closes what is on top (`src/ui/back.ts`). The browser's history only gets a count of open layers, never which chat is open, because it is stored unencrypted and may be synced.
- With a mouse or a keyboard, the browser's Back and Forward lead through the chats and messages that the person went to (`src/ui/trail.ts`), and Beepette has no buttons of its own for it. Each place is a number in the browser's history. What it stands for is only in memory, so a reload starts afresh. By touch, Back returns to the earlier place before it closes the chat.
- Use what the browser offers before building a control for it, and check that it works in the installed app too. That has two manifests: on a computer it asks for a window with the browser's Back button, which on a phone would only take up room.

## Dependencies

A maintained library is preferred when it does the whole job. These parts are Beepette's own for a reason:

| Part                                       | Why there is no library                                                |
| ------------------------------------------ | ---------------------------------------------------------------------- |
| Removing locations (`src/domain/photo.ts`) | Those considered only read metadata, or only handle JPEG               |
| Typed formatting (`src/domain/rich.ts`)    | Markdown libraries change ordinary text                                |
| Message HTML (`src/matrix/html.ts`)        | Sanitisers return HTML, and the interface needs data                   |
| Search index (`src/domain/search.ts`)      | The library considered doesn't match the middle of a word              |
| FLOE decryption (`src/matrix/floe.ts`)     | matrix-js-sdk doesn't support the format yet. Remove this once it does |

The inbox loads only when opened. Mediabunny, ical.js and the emoji list load on first use. The build keeps only the choices, search words and tones the picker uses. The SDK's ESM entry lets unused exports drop out. Its browser entry exposes them all on the page. Beepette only uses the Rust store, so it needs no legacy browser store for migration.

The SDK also brings along code for calls, widgets and name comparison that Beepette has no use for, and offers no way to leave it out. At build time, the small files in `src/matrix/lean` take the place of those parts. Only the matcher for push rules does real work: it counts mentions, so it must match exactly what the SDK's own would. The build fails if a new version of the SDK needs more of a part, or if something else brings the code back. Unit tests run with the whole SDK, and `pnpm run test:matrix` with the lean one.

Two versions of TypeScript are installed. `@typescript/native` is the compiler that checks the types. `typescript` is version 6, because typescript-eslint's support for the native compiler is still experimental. Drop it once that is stable.

## Performance

Cloudflare can preload the stylesheet and browsers can reuse files under `/assets/` for a year because the build puts a content hash in each name. Keep the page and the service worker revalidating so browsers discover updates. Social previews and crawler instructions stay out of the offline cache. A fresh install keeps sign-in and the demo. Opening a live inbox adds the SDK, WebAssembly and search worker together. Updates keep that set for browsers that already have it, so an upgrade cannot strand a saved account offline.

The build checks the scripts each page imports, counting shared files once. Sign-in gets 310 kB, an opened inbox 1.6 MB, the demo 860 kB and each JavaScript file 500 kB after minification, before compression. The built assets for offline use get 1.5 MB before an account opens and 7.2 MB in all, including WebAssembly. An update downloads only the files whose names changed, so libraries are kept apart from code that changes with every release.

`pnpm run test:speed` and the unit tests enforce these budgets, with 1,000 invented chats:

| Measure                              | Budget |
| ------------------------------------ | ------ |
| Switching chats, 95th percentile     | 100 ms |
| Showing a key press, 95th percentile | 50 ms  |
| Searching 100,000 messages           | 200 ms |
| Memory added by 1,500 chat switches  | 10 MB  |
| Memory added by reading back 7 times | 2 MB   |

Loaded messages stay in memory until the page closes: about 3 KB each in local tests, and more while their chat is open. Message files are held up to 200 MB, plus those of the open chat. The page keeps up to 128 unused profile pictures or failed lookups, releasing older picture URLs. Memory over days of use is unproven. Measure long sessions in a Chrome that Playwright isn't attached to, since Playwright keeps a record of every request.

A photo whose smaller picture looks as good in the chat shows that until it is opened. While the browser asks sites to save data, photos wait for a press, as with the setting for it.

The encryption library has memory of its own, which grows with the largest file and never shrinks. Free its objects that hold a file as soon as they were used, or each file adds to it.

A message that didn't change keeps its object, so that only changed rows are drawn again. The list and its actions share one sort order. Keep the virtualizer's row key function and React's subscriptions stable across renders to reuse measurements and listeners.

Search restores messages directly from the saved parts and writes them into their destinations without spreading a whole chat into function arguments. A long chat can exceed the browser's argument limit. The earliest possible expiry lets saves skip scanning the whole index until a disappearing message could be due.

## GIF search

GIFs come from [KLIPY](https://klipy.com), and only in a build that has a [key](self-hosting.md#gif-search). Nothing is asked until the person opens the **GIFs** tab. [KLIPY's rules](https://docs.klipy.com/integration-requirements) shape the rest: requests come straight from the browser and not through a proxy, answers keep their order and aren't mixed with others, files aren't cached, and the field says "Search KLIPY". The [logo](https://docs.klipy.com/attribution) above it is KLIPY's own. The key is therefore public. KLIPY isn't sent an id for the person.

A picked GIF waits in the composer like any file, and is sent as an encrypted copy. `src/domain/gifs.ts` picks its format by what the network declares for `fi.mau.gif`: a clip marked as a loop, else a GIF picture, else an ordinary video.

## Deliberately left out

| Feature                                                    | Reason                                                                                                                                                                                                       |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Beeper's paid features, such as sending later or incognito | An unofficial client shouldn't bypass Beeper's plans. Typing and read notices are always sent for the same reason                                                                                            |
| Creating reminders, snoozes and labels                     | They count against plan limits. Changing which chats a label has doesn't                                                                                                                                     |
| Push notifications                                         | Registering for push might affect the person's other Beeper apps, which is untested                                                                                                                          |
| Blocking people                                            | Showing and undoing a block reliably hasn't been worked out. Published bridge code has a `com.beeper.user_blocked` field, which Beepette doesn't read. Message requests say where to block or report instead |
| Pinned messages                                            | The bridge library doesn't write them                                                                                                                                                                        |
| Sticker search and embedded maps                           | An outside service would see what people look for                                                                                                                                                            |
