# Beepette

**[Launch Beepette](https://beepette.app)** · **[Try the demo](https://beepette.app/?demo)**

[![Website status](https://img.shields.io/website?url=https%3A%2F%2Fbeepette.app&label=deployment)](https://beepette.app)
[![CI](https://github.com/astiskala/beepette/actions/workflows/check.yml/badge.svg?branch=main)](https://github.com/astiskala/beepette/actions/workflows/check.yml)
[![Licence: AGPL v3](https://img.shields.io/badge/licence-AGPL--3.0-8a2a63)](LICENSE)

Beepette is a desktop-style web client for [Beeper](https://www.beeper.com). It puts your WhatsApp, Signal, Telegram and other chats in one keyboard-friendly inbox, and talks directly to Beeper's servers from your browser.

Beepette is an independent, unofficial project. It is not made, endorsed or supported by Beeper.

<picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/dark.png" />
    <img src="docs/images/light.png" alt="Beepette showing the inbox on the left and an open group chat on the right, with invented chats" />
</picture>

<picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/activity-dark.png" />
    <img src="docs/images/activity-light.png" alt="Activity listing the threads of all chats, next to a group chat and one of its threads" />
</picture>

<img src="docs/images/phone.png" alt="Beepette on a phone: a chat being swiped to archive it, an open chat, and the menu of a message with quick reactions" />

## Features

- **Inbox:** pins, archive, low priority, mute, unread marks, message requests, and filters by network or label, and for unread or unanswered chats, drafts, direct chats or groups.
- **Outbox:** messages that wait, failed, may not have been sent, or that the network hasn't confirmed, with the reason and what you can do. The same opens from the message in its chat.
- **Activity:** messages that mention you, replies to yours, and threads, from all chats, one network or one label. Looking at them doesn't mark a chat as read.
- **Conversations:** photos, GIFs, files, voice messages, polls, locations, formatting, mentions, replies, threads, reactions, edits, forwarding and deleting.
- **New chats and groups:** write to a contact, someone from a group, or a phone number, username or name you look up, and create groups. What is offered depends on the network.
- **Groups:** change the name, the description or the members, and start a direct chat with someone in the group.
- **Notifications:** for all messages, for direct chats and mentions, or only for mentions, and for the networks you choose.
- **Merged chats:** one person's chats on several networks shown as one, within the limit of your Beeper plan.
- **Several at once:** select chats to archive, mute or mark them as read together, or to move them to low priority.
- **Search:** full-text search of the messages this browser has read, with filters for network, account, kind of chat, sender, dates, and photos, videos, files, voice messages or links. Type them if you like, as in `from:me has:file after:2026-01-01 "hotel reservation"`; the empty search box lists what there is.
- **Go to a date:** press `G` in a chat, or use its menu, to read the messages of any day that Beeper still has.
- **Back and forward:** your browser's Back and Forward return to the chat, the message or the search results you came from, at the place where you were reading.
- **Keyboard:** press `?` or Ctrl+/ for all shortcuts, or Ctrl+K (Cmd+K on a Mac) to find a chat or action.
- **Phones and tablets:** swipe a chat to archive it or mark it as read, swipe a message to reply, and press and hold either for everything else.
- **Display:** set the size of message text, the spacing, a higher contrast and less motion in the settings. They apply to this browser.
- **Troubleshooting:** shows whether a problem is in the connection, encryption, this browser's storage, search or the outbox. Open it in the settings, or from the line under the chat list.
- **Offline and private:** opens without a connection, keeps its saved data encrypted, and can lock with a passphrase.

What you can do in a chat depends on its network. Beepette only offers what the network says it supports.

## Use the hosted app

Open [Beepette](https://beepette.app) in your browser. No installation is needed, but many browsers can install it as an app. The [demo](https://beepette.app/?demo) uses invented chats and needs no account.

## Self-host

Beepette is a set of static files, with no server or database of its own. To run it on your own computer, you need [pnpm](https://pnpm.io/installation), and [Node.js](https://nodejs.org) 24.15 or a later 24 release, or 26 and newer.

```sh
git clone https://github.com/astiskala/beepette.git
cd beepette
pnpm install
pnpm start
```

Then open <http://127.0.0.1:5180>. To look around without an account, open <http://127.0.0.1:5180/?demo>. Everything in the demo is invented, and nothing leaves your browser.

To reach your copy from other devices, put it on a web server with HTTPS. [docs/self-hosting.md](docs/self-hosting.md) covers your own server, Cloudflare and updates. To put a copy in your own Cloudflare account without installing anything:

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/astiskala/beepette)

## Sign in

1. Open the hosted app or your own copy (<http://127.0.0.1:5180> for local use) and sign in with your Beeper username and password. If you normally use an email code, [create a password](https://help.beeper.com/quick-references/how-can-i-reset-or-set-a-password) first.
2. Press **Verify**, then compare emojis with a device where you already use Beeper, or enter your recovery key. This lets the browser read encrypted messages. You can't send or change anything before it.
3. If the other device didn't pass on the key for older messages, choose **Unlock older messages** and enter your recovery key.

To leave, open the settings and choose **Sign out**. This deletes local account data and asks Beeper to sign out the device. If Beeper can't be reached, remove the device named Beepette in Beeper's settings.

To sign out a browser that you can't get to, remove that device too. The next time Beepette reaches Beeper there, it deletes the saved chats and search index, and keeps only messages you hadn't sent.

## Limitations

Beepette is early software. Some network actions have only been tested against a local server. Check the [protocol tables](docs/protocol.md) for what has been tried on a real account.

- **Beeper Cloud only.** Chats connected "on device" never reach Beeper's servers, so a web client can't show them.
- **Notifications need an open page.** There is no push service. The choice of what notifies applies to this browser, while muting a chat syncs with Beeper.
- **Search covers this browser only.** Beeper's servers can't search encrypted messages. Beepette says how far back it has read, and can read further when asked. **Settings → Troubleshooting** shows what the search index holds, and can rebuild or clear it.
- **Activity comes from the search index.** It covers the same messages, and clearing the index empties it too. It leaves out mentions of everyone in a group, such as `@everyone`, and after a long time away it may not mark the older of the unread messages as new.
- **Reminders and snoozes are read-only.** Set them in Beeper. Beepette shows them, but doesn't alert you when a reminder is due.
- **Labels are made in Beeper.** Beepette can add chats to them and take chats out.
- **Not every network confirms messages.** The outbox can only show that a message is held up on networks that report what became of it, and covers the messages of the last week that this browser has loaded.
- **Drafts stay in this browser.** The Drafts filter lists them with where they go. They survive a reload, but attached files don't, and Beeper's synced drafts don't appear.
- **Location data is removed from common photo and video formats only.** See [Files you send](SECURITY.md#files-you-send).
- **Browsers:** Chrome gets the most testing. The automated tests also run in Firefox and WebKit, Safari's engine. Recording a voice message hasn't been tested in Safari.

Beepette implements what Beeper's free plan includes. It has no paid features of its own and doesn't unlock any of Beeper's.

## Your account and privacy

Your browser connects directly to Beeper for chats. The hosted app and demo use [Cloudflare Web Analytics](https://developers.cloudflare.com/web-analytics/) to measure visits and page performance. The hosted app also reports errors and blocked resources. The signed-in app [shares feature counts](docs/architecture.md#feature-counts) by default. Turn off **Help improve Beepette** at sign-in or in **Settings → Data and privacy**. Self-hosted builds leave reporting and analytics off by default. [SECURITY.md](SECURITY.md) explains what is protected, and what isn't.

Your account stays under [Beeper's terms](https://www.beeper.com/terms). These incorporate [Automattic’s terms](https://automattic.com/tos/) and restrict automated data collection and reverse engineering. Beeper can suspend your account. The networks you connect have their own rules as well. You use Beepette at your own risk.

## Getting help

For help, email [support@beepette.app](mailto:support@beepette.app) or [open a GitHub issue](https://github.com/astiskala/beepette/issues/new). **Settings → Feedback** lets you review and save diagnostics.

Report [security vulnerabilities](SECURITY.md#reporting-a-vulnerability) privately to [security@beepette.app](mailto:security@beepette.app).

## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) covers setup, tests and conventions. [docs/architecture.md](docs/architecture.md) explains how the code fits together, and [docs/protocol.md](docs/protocol.md) how it works with Beeper.

Much of Beepette was written with AI coding assistants, directed by its maintainer. The tests, architecture rules and request guard apply to every change, whoever or whatever wrote it.

## Licence

Beepette is licensed under the [GNU Affero General Public License, version 3](LICENSE).

The GitHub mark comes from [Octicons](https://github.com/primer/octicons) ([MIT](docs/octicons-LICENSE)).

Network names and logos belong to their owners, and only show which service a chat belongs to. Most logos come from [Simple Icons](https://github.com/simple-icons/simple-icons/tree/16.41.0) (CC0). LinkedIn and Slack are recoloured from [Font Awesome Free](https://fontawesome.com/license/free) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)). The Beeper mark is from [Beeper's website](https://www.beeper.com). The KLIPY logo is [KLIPY's own](https://docs.klipy.com/attribution). The [Google Messages icon](<https://commons.wikimedia.org/wiki/File:Google_Messages_icon_(2022).svg>) is Google's, from Wikimedia Commons, which lists it as public domain. The FLOE test file is Snowflake Labs’ [Go test vector](https://github.com/Snowflake-Labs/floe-specification/blob/main/kats/go_GCM256_IV256_4K_ct.txt), converted from hex to binary ([Apache-2.0](src/matrix/fixtures/LICENSE)).
