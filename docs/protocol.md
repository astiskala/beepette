# Beeper and Matrix protocol

Beeper's server speaks [Matrix](https://spec.matrix.org/v1.13/client-server-api/), and bridges connect it to each network. Beeper adds formats of its own, many of them undocumented. This page is the reference for each one that Beepette uses, where the knowledge comes from, and how far it has been checked.

Code that reads these formats lives in `src/beeper` and `src/matrix`. All of it treats its input as untrusted.

## How to read the tables

**Source** says how strong the evidence is:

- **Published:** the Matrix specification or a proposal (MSC), or source code from Beeper or the [mautrix](https://github.com/mautrix) bridges that Beeper uses.
- **Community:** notes or code from another independent client. Beeper hasn't confirmed them, and we don't know how each project obtained them. They are references only; don't copy code from them.
- **Observed:** seen in an account's own data, with no published source.

**Checked** says what was tried on a real account:

- **Yes:** the format was used and worked.
- **Read:** seen and read correctly, but Beepette hasn't written it there, or never does.
- **No:** only tested against the local server in `tests/matrix`, which imitates bridges.

Links to code are pinned to the version that was read.

## Rooms and networks

| Format                                                                                | Meaning                                                                                                                                                      | Source                                                                           | Checked                            |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- | ---------------------------------- |
| Room type                                                                             | A room is a chat if it has no type, or `com.beeper.local`. Other types hold Beeper's reminders, bookmarks and the like                                       | Published: [Matrix][mx-types]. Community for `com.beeper.local`: [beeper-rs][rs] | Read, except `com.beeper.local`    |
| `m.bridge`                                                                            | The network (`protocol.id`), server (`network.id`) and bot behind a chat                                                                                     | Published: [mautrix-go][go-state]                                                | Read                               |
| `com.beeper.room_type`, `com.beeper.room_type.v2`                                     | `dm` marks a direct chat. Anything else is a group                                                                                                           | Published: [mautrix-go][go-state], [`getBridgeInfo`][go-portal]                  | Read                               |
| `fi.mau.receiver` in the channel of `m.bridge`                                        | Which of the person's accounts a chat belongs to                                                                                                             | Published: [mautrix-go][go-state]                                                | Read, with one account per network |
| `com.beeper.bridge_name` in `m.bridge`                                                | The bridge's name, as used by the chat list rules                                                                                                            | Observed                                                                         | Read                               |
| `com.beeper.message_request` in the channel of `m.bridge`                             | The person hasn't accepted this chat yet                                                                                                                     | Published: [mautrix-go][go-state]                                                | Read, on LinkedIn                  |
| `com.beeper.bridge.is_bridge_bot`, `com.beeper.bridge.is_network_bot` in a membership | Marks bots, which aren't shown as people                                                                                                                     | Published: [mautrix-go][go-beeper]                                               | Read                               |
| `com.beeper.room_features`                                                            | What the network supports: message and file types, formatting, limits, group changes. Levels run from -2 (rejected) to 2 (full), and Beepette offers 1 and 2 | Published: [mautrix-go][go-caps]                                                 | Read                               |
| `com.beeper.chat_list_rules`                                                          | `visibility` by `network` or `network.server`. `none` hides the chats, `dmOnly` hides groups                                                                 | Community: [beeper-rs][rs]                                                       | Read, `none` only                  |
| "Removed from Beeper" room                                                            | Holds Beeper's removal records. Recognised by its exact name and topic, both written by the room's creator, with no bridge                                   | Observed                                                                         | Read. Other wordings are unknown   |

Rules that follow:

- **No bridge at all.** People on Beeper are [Matrix accounts][matrix-chats] (`@name:beeper.com`), so a chat between them is an ordinary Matrix room without `m.bridge`. Bridges and the people they speak for have [addresses on `beeper.local`][bbctl]. A room counts as a chat on Beeper itself only if `beeper.local` neither made it nor appears among its members or rights, and it holds no trusted `m.bridge` or `com.beeper.room_features`, not even an empty one. Anything else without a clear record is read-only. Not checked on a real account.
- **What works there.** With no bridge to declare features, everything in the [Matrix specification](https://spec.matrix.org/v1.13/client-server-api/) that Beepette can send is offered, and polls. Timers and group changes aren't.
- **Trust.** `m.bridge`, features and merged-chat records count only from the person or a `beeper.local` account, where Beeper's bridges live. Delivery reports count only from the bridge's bot, and an attached sender name only from the bridge's server. Anyone in a room could fake them otherwise.
- **Compare ids, never names.** One connection can appear under two display names.
- **Records must agree.** If two `m.bridge` records name different networks or accounts, or the newest names no account while an older one does, the chat is read-only.
- **The older name is skipped.** Bridges also write the record as `uk.half-shot.bridge` ([mautrix-go][go-portal]). Beepette asks the server to leave it out of a sync, and drops it if it comes. Whether Beeper's server leaves it out is unverified.
- **SMS and RCS are one network.** The [Google Messages bridge][gm] uses the ids `gmessages-sms` and `gmessages-rcs` for one connection.

## Chat state

| Format                                                     | Meaning                                                                                                                                                                                                   | Source                                                                                 | Checked                                                |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `com.beeper.inbox.done`                                    | Archived up to `at_order`, or `updated_ts`. Something newer, or a later unread mark, brings the chat back. Empty content takes it out of the archive                                                      | Published: [Beeper's Synapse][synapse]. Community for the last two: [booplet][booplet] | Yes                                                    |
| `com.beeper.inbox` endpoint, `inbox_state`                 | Sets archive, read and unread together, with one timestamp                                                                                                                                                | Published: [Beeper's Synapse][synapse], [mautrix-go][go-requests]                      | Yes                                                    |
| `com.beeper.hs.order` in `unsigned`                        | The server's own order of events                                                                                                                                                                          | Published: [mautrix-go][go-events]                                                     | Read                                                   |
| `m.marked_unread`, formerly `com.famedly.marked_unread`    | Marked as unread by hand. The older name is only read                                                                                                                                                     | Published: [mautrix-go][go-type] for the first                                         | Yes, for the first                                     |
| `com.beeper.mute` and a room push rule                     | `muted_until` in milliseconds, or below 0 for good. Both are written, because Beeper's server doesn't derive one from the other                                                                           | Published: [mautrix-go][go-account], [Matrix][mx-push]                                 | Yes, without an end time                               |
| `m.favourite`, `m.lowpriority` room tags                   | Pinned, and low priority                                                                                                                                                                                  | Published: [Matrix][mx-tags]                                                           | Yes                                                    |
| `com.beeper.favourites_order`                              | The order of the pins. A merged chat is listed as itself                                                                                                                                                  | Community: [beeper-client][fern]                                                       | Yes. That Beeper's apps follow a change is unconfirmed |
| `com.beeper.disappearing_timer` state                      | `type` is `after_send`, `after_read` or `after_read_by_recipient`, and `timer` is in milliseconds. Repeated on each message sent. Empty content turns it off                                              | Published: [mautrix-go][go-state], [portal.go][go-portal]                              | Yes, on WhatsApp                                       |
| `com.beeper.chats.snoozed`                                 | `snoozed_until_ms`. Empty when ended. Read-only                                                                                                                                                           | Observed                                                                               | Read                                                   |
| `com.beeper.reminders` room, `com.beeper.message_reminder` | One encrypted message per reminder. `com.beeper.relates_to` names the chat and message, `remind_at_ms` the time. It stays until it is marked done. Read-only                                              | Observed                                                                               | Read                                                   |
| `com.beeper.label`, `com.beeper.label.color`               | A label is a space with this mark in `m.room.create`, a `color_index` counted from 0, and one `m.space.child` per chat, set and dropped as in a [merged chat](#merged-chats). A label itself is only read | Observed                                                                               | Read. Changes only on the test server                  |

An `at_order` of the lowest safe integer means that the chat had no known message when it was archived. Beepette then goes by time, or loading old history would unarchive it. This is inferred from observed data.

Assumptions: a snoozed chat stays away until its time even if something new arrives, gives no notification, and works the same for a merged chat. Beeper describes snoozing [in its help](https://beeper.helpjuice.com/beeper-plus/chat-reminders-getting-started-guide), but not these cases.

## Merged chats

A merged chat is a room of type `com.beeper.union`, with `com.beeper.union: true` in `m.room.create` and one `m.space.child` per member.

| Operation   | Form                                                                                                      | Source                                         | Checked                            |
| ----------- | --------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ---------------------------------- |
| Create      | `createRoom` with one `m.space.child` per chat, whose `via` names the account's server                    | Community: [Unisend][unisend], [beeper-rs][rs] | Yes                                |
| Add, remove | Set `via` on the child record, or drop it. Unknown fields stay                                            | Community: the same                            | Yes, both ways with Beeper Desktop |
| Split       | Leave and forget the merged chat's room                                                                   | Community: the same                            | Yes                                |
| Plan limit  | `max-merge-chats` in `com.beeper.feature_flags`, under `features.desktop` or `features.*`. -1 is no limit | Community: [Unisend][unisend]                  | Read, under `*`                    |

- Only direct chats can be merged, up to 16, and each in one merged chat at most. This follows what the community sources say Beeper's own editor allows.
- If the plan's limit can't be read, it counts as one. Merged chats beyond the limit stay hidden, oldest kept, as in Beeper.
- A child record links a chat only if its `via` holds valid server names.

## Messages

| Format                                                                     | Meaning                                                                                                                                                                                                                       | Source                                                                           | Checked                               |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------- |
| `com.beeper.message_send_status`                                           | What the network did with a message: pending, sent, delivered or failed. The reasons `m.event_too_old`, which bridges give for a timeout, and `m.bridge_unavailable` leave open whether it arrived. Not every network reports | Published: [mautrix-go][go-beeper]                                               | Read                                  |
| `com.beeper.per_message_profile`                                           | The sender's name, for someone the bridge has no account for                                                                                                                                                                  | Published: [mautrix-go][go-message]                                              | No                                    |
| `com.beeper.action_message`                                                | A call                                                                                                                                                                                                                        | Published: [mautrix-go][go-beeper]                                               | Read, on WhatsApp                     |
| `com.beeper.disappearing_timer` in a message                               | When this message disappears. The end is certain only with `after_send`                                                                                                                                                       | Published: [mautrix-go][go-beeper]                                               | Read, on WhatsApp                     |
| `com.beeper.view_limited`                                                  | A view-once file. Shown as unsupported                                                                                                                                                                                        | Published: [mautrix-go][go-message]                                              | No                                    |
| `com.beeper.linkpreviews`, with `beeper:image:encryption`                  | Link previews made by the sender's app. Never sent. Shown only for an address that the message holds                                                                                                                          | Published: [mautrix-go][go-beeper], [MSC4095][msc4095]                           | No                                    |
| `com.beeper.reaction.shortcode`                                            | The name of a custom emoji. Shown in place of its picture                                                                                                                                                                     | No source recorded. Without it, "custom emoji" is shown                          | No                                    |
| `com.beeper.exclude_from_timeline`, `fi.mau.implicit_name`                 | Group changes that only bring a chat up to date, or a name made from its members. Not announced                                                                                                                               | Published: [mautrix-go][go-portal]                                               | No                                    |
| Formatting, with `data-mx-spoiler`                                         | Matrix HTML, limited to what the features list                                                                                                                                                                                | Published: [Matrix][mx-html], [mautrix-go][go-caps]                              | Yes, except spoilers                  |
| Mentions                                                                   | A `matrix.to` link and `m.mentions`, where the features list `user_link`                                                                                                                                                      | Published: [WhatsApp][wa-from], [Signal][si-html] bridges                        | No                                    |
| Locations, `m.location` with `geo_uri`                                     | Offered with `location_message`                                                                                                                                                                                               | Published: [Matrix][mx-location], [WhatsApp bridge][wa-location]                 | Yes, sent on WhatsApp                 |
| Polls: `org.matrix.msc3381.poll.start`, `org.matrix.msc3381.poll.response` | Questions, options and votes. `org.matrix.msc3381.poll.disclosed` shows counts at once. Text is in `org.matrix.msc1767.text`                                                                                                  | Published: [MSC3381][msc3381], [mautrix-go][go-poll], [WhatsApp bridge][wa-poll] | Yes, on WhatsApp, Signal and Telegram |
| `org.matrix.msc3381.poll.end`                                              | The end of a poll. Never sent                                                                                                                                                                                                 | Published: [MSC3381][msc3381]                                                    | No                                    |
| `m.receipt`, `m.typing`                                                    | Who has read and who is typing. Bridges pass both on                                                                                                                                                                          | Published: [Matrix][mx-receipts], [mautrix-go][go-portal]                        | No                                    |

Activity reads `m.mentions` as [Matrix][mx-mentions] defines it. `room`, which mentions everyone, isn't used.

Only a message with an `m.thread` relation ([Matrix][mx-threads], written by bridges in [`applyRelationMeta`][go-portal]) belongs to a thread. In the chat it is shown as a reply. Clients also point `m.in_reply_to` at the previous message, for apps that don't know threads, so Beepette quotes the start of the thread instead. It sends the same form, with `is_falling_back`, where `com.beeper.room_features` offers `thread` at level 1 or 2, which is when [the bridge reads it][go-portal]. The [Slack][slack-caps], [WhatsApp][wa-caps] (announcement groups) and [Telegram][tg-caps] (some bots) bridges declare it. Sending in a thread was checked on the test server only. An ordinary reply to a message in a thread also joins it on the network, but the thread view doesn't count it.

## Files

| Format                                                        | Meaning                                                                                                                                                                           | Source                                                       | Checked           |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ----------------- |
| Encrypted attachments                                         | Decrypted by the Matrix library. Refused without a SHA-256 hash                                                                                                                   | Published: [Matrix][mx-encrypted]                            | Yes               |
| FLOE attachments, `com.beeper.floe.v1` or `v3`                | Holds `floe_key` and `floe_header`. The hash is optional, since every segment is authenticated, but one that is there must match                                                  | Published: [MSC4571][msc4571], [FLOE](https://c2sp.org/FLOE) | Read, on WhatsApp |
| Voice: `org.matrix.msc3245.voice`, `org.matrix.msc1767.audio` | Ogg Opus with a duration and waveform                                                                                                                                             | Published: [MSC3245][msc3245], [mautrix-go][go-message]      | Yes               |
| `fi.mau.gif`                                                  | A short silent clip that plays as a loop. The features list under the same name what a network takes as a GIF                                                                     | Published: [mautrix-go][go-message], [features][go-caps]     | No                |
| `thumbnail_file`, `thumbnail_url`                             | A smaller JPEG beside a photo or video                                                                                                                                            | Published: [Matrix][mx-image]                                | Yes, on WhatsApp  |
| Stickers, `m.sticker`                                         | Offered under `file` in the features                                                                                                                                              | Published: [Matrix][mx-sticker], [mautrix-go][go-caps]       | No                |
| Contact cards, `m.file` of type `text/vcard`                  | Read as data, up to 1 MB. Telegram sends contacts as plain text                                                                                                                   | Published: [WhatsApp bridge][wa-contact]                     | Sent only         |
| Pictures                                                      | `m.room.avatar`, then `channel.avatar_url` in `m.bridge`, then the other person's. A bridge answers 404 when one [was removed or is hidden][wa-avatar], and initials show instead | Published: [Matrix][mx-avatar], [mautrix-go][go-state]       | Read              |

Media downloads redirect to storage hosts, which the content security policy in `vite.config.ts` lists:

| Host                                         | Evidence                                                                                                                                                                                                                                                                                    |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Any bucket in Beeper's Cloudflare R2 account | Observed. Files move between buckets, so a fixed list would break                                                                                                                                                                                                                           |
| `https://s3.eu-central-1.wasabisys.com`      | Observed                                                                                                                                                                                                                                                                                    |
| `https://*.media.beeper.com`                 | Observed as blocked redirects to `local.eu-central-2` and `remote.eu-central-2`. Public DNS and certificate logs also list `local`, `remote` and `thumbnails` names in other European and US regions. That downloads redirect to those is inferred, and a completed download is unconfirmed |

Naming single hosts there would break files for accounts in other regions, and the pattern trusts nobody but Beeper. Wasabi is shared with other customers, so it is listed by exact host. [Fetch](https://fetch.spec.whatwg.org/#http-redirect-fetch) drops the authorization header on a redirect to another origin.

## Requests to a bridge

| Action                                 | Form                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Source                                           | Checked                     |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | --------------------------- |
| Accept a message request               | `com.beeper.accept_message_request` with empty content, offered with `message_request`. A message accepts too, and on some networks a reaction (`autoAcceptMessageRequest`)                                                                                                                                                                                                                                                                                                                                                                                                            | Published: [mautrix-go][go-portal]               | No                          |
| Start a chat with someone from a group | A direct room that invites them. The bridge (`handleGhostDMInvite`) turns it into the chat. Abandoned after 45 seconds without an answer                                                                                                                                                                                                                                                                                                                                                                                                                                               | Published: [mautrix-go][go-invite]               | No, only for existing chats |
| Change a group                         | `m.room.name`, `m.room.topic` or `m.room.member` state, offered with `state` and `member_actions`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Published: [mautrix-go][go-portal]               | No                          |
| Delete a chat                          | `com.beeper.delete_chat`, offered with `delete_chat`, and with `from_message_request` for a request not yet accepted. In a group, the bridge leaves first. Sent unencrypted: in [Telegram][tg-delete] channels and in [Signal][si-delete] groups that have ended, members may send this type but nothing encrypted. A chat keeps the rights it had until its bridge looks at it again, and Telegram's gives members this one [since December 2026][tg-members], so without it Beepette first says that the chat is being viewed. Bridges ignore a plain leave unless configured for it | Published: [`handleMatrixDeleteChat`][go-portal] | No                          |

A chat isn't started this way when the person has two accounts on the network, because the bridge would pick one by itself.

### New chats and groups

Bridges have an API for this below `/_matrix/provision/v3`. Beepette asks for it at `/_matrix/client/unstable/com.beeper.bridge/{bridge}/_matrix/provision/v3`, where `{bridge}` is the chat's `com.beeper.bridge_name`.

| Part                                                                                                                                     | Source                                                                                                               | Checked |
| ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------- |
| The address in front of the API                                                                                                          | Community: [samtal][samtal]. That `com.beeper.bridge_name` is the name to use there was observed                     | Yes     |
| `capabilities`, and `contacts` and `create_group` with the login in `login_id`                                                           | Published: [mautrix-go][go-provisioning]                                                                             | Yes     |
| `logins`, `resolve_identifier`, `search_users`, `create_dm`, with the login in `login_id`                                                | Published: [mautrix-go][go-provisioning]                                                                             | No      |
| `group_creation.group` in `capabilities`: whether a name or people are allowed or required, and their lengths                            | Published: [mautrix-go][go-network]. Names are [measured in bytes][go-create], and the people don't include yourself | Yes     |
| `viewing_chat/{chat}`, which needs no login. Telegram's bridge then [asks the network about the chat again][tg-view], at most once a day | Published: [mautrix-go][go-provisioning]                                                                             | No      |
| `mxid` and `failed_participants` in the answer of `create_group`                                                                         | Published: [mautrix-go][go-create]                                                                                   | No      |

- Nothing is offered unless the bridge answers `capabilities` at that address. Members of groups can still be written to as above.
- The login is always named, because the bridge would pick one by itself. It is the `fi.mau.receiver` of the account's chats. If none names one, it is the only one that `logins` lists.
- A group whose answer is lost isn't asked for again, as it may exist. Some networks return the group there is already with the same people.

What the bridges declare. Beepette reads it from the bridge each time, so this table is not in the code. Google Chat, Bluesky and Zulip declare none of it.

| Network                                      | Finds people by                               | Groups                                        |
| -------------------------------------------- | --------------------------------------------- | --------------------------------------------- |
| [WhatsApp][wa-caps]                          | Contacts, phone number                        | 1 or more people, name optional               |
| [Signal][si-caps]                            | Contacts, phone number, username              | Name required                                 |
| [Telegram][tg-caps]                          | Contacts, phone number, username, name search | 1 to 200 people, name required                |
| [Google Messages][gm-caps]                   | Contacts, any phone number                    | 2 or more people. RCS can ask for a name      |
| [Messenger][meta-caps], [Instagram][ig-caps] | Name search                                   | 2 to 250 people, no name                      |
| [Slack][slack-caps]                          | Name search                                   | Group messages of 2 to 8 people. Not channels |
| [X][x-caps]                                  | Username                                      | None                                          |
| [LinkedIn][li-caps]                          | Name search                                   | 2 or more people, name required               |
| [LINE][line-caps]                            | Contacts, name search                         | 1 to 100 people, name optional                |
| [GroupMe][groupme-caps]                      | Contacts                                      | Name required                                 |
| Discord (observed)                           | Contacts, name search                         | 1 or more people, name optional               |
| WeChat (observed)                            | Contacts, phone number, username              | 2 or more people, no name                     |

## Permitted requests

`src/matrix/guard.ts` is the authority on what may leave the browser. Anything not listed here is refused. Paths are below `/_matrix/client/v3`, or another version the library uses, unless shown in full.

| Request                                                                                                            | Allowed                                                                                            |
| ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `GET` below `/_matrix/client`                                                                                      | Always, except to a bridge. Only media downloads may follow redirects                              |
| `GET` from a [bridge](#new-chats-and-groups): `capabilities`, `logins`, `contacts`, `resolve_identifier/{address}` | Always                                                                                             |
| `POST` to a bridge: `search_users`, `viewing_chat/{chat}`, `create_dm/{person}`, `create_group/group`              | Only the exact request the person is making, once                                                  |
| `POST /login`, `/logout`, `/keys/upload`, `/keys/query`, `/keys/claim`, `/user/{me}/filter`                        | Always                                                                                             |
| `PUT /sendToDevice/{type}/{id}`                                                                                    | Always, for the encryption library's own five types                                                |
| `PUT /sendToDevice/m.key.verification.{step}/{id}`                                                                 | Only to the person's own devices, while they compare emojis. See below                             |
| `POST /keys/signatures/upload`                                                                                     | Only while verifying                                                                               |
| `PUT /_matrix/client/unstable/com.beeper.inbox/user/{me}/rooms/{chat}/inbox_state`                                 | Once verified                                                                                      |
| `PUT` account data of a chat: `com.beeper.inbox.done`, `com.beeper.mute`                                           | Once verified                                                                                      |
| `PUT` account data: `com.beeper.favourites_order`                                                                  | Once verified                                                                                      |
| `PUT`, `DELETE /pushrules/global/room/{chat}`                                                                      | Once verified                                                                                      |
| `PUT`, `DELETE` room tags `m.favourite`, `m.lowpriority`                                                           | Once verified                                                                                      |
| `PUT /room_keys/keys`                                                                                              | Once verified. Adds keys to the existing backup, so that other devices can read what was sent here |
| `PUT /rooms/{chat}/send/{type}/{id}`                                                                               | Only the announced chat, type and transaction id                                                   |
| `POST /_matrix/media/v3/upload`                                                                                    | Only the file of a message being sent                                                              |
| `PUT /rooms/{chat}/redact/{event}/{id}`                                                                            | Only what the person is deleting                                                                   |
| `PUT /rooms/{chat}/typing/{me}`                                                                                    | Only while the person writes there. Never to someone whose request isn't accepted                  |
| `PUT /rooms/{chat}/state/{type}` for the timer, name, topic, or one member                                         | Only the setting the person is changing                                                            |
| `POST /createRoom`                                                                                                 | Only a private room while merging, or a chat with the one person invited                           |
| `PUT /rooms/{merged chat or label}/state/m.space.child/{chat}`                                                     | Only the link being changed                                                                        |
| `POST /rooms/{room}/leave`, `/forget`                                                                              | Only a merged chat being split, or a new room that didn't become a chat                            |

[Comparing emojis][mx-sas] sends the steps `request`, `start`, `accept`, `key`, `mac`, `done` and `cancel`. `ready` isn't among them, because Beepette only verifies when asked to here, and never answers a request from another device.

## Server behaviour

These were observed on Beeper's server and aren't documented:

- It ignores a filter on event types, so finding a chat's newest message means reading past other events.
- The first sync often holds no message for a chat.
- Bridges also make rooms for old contacts, with no message in them.
- It still returns a deleted message as the newest one.
- It returns only full-size profile pictures.
- The first sync of a large account can be silent for minutes, so Beepette allows it ten.

## Unverified

Beyond the rows marked "No":

- That messages stay readable over days or weeks of use.
- Comparing emojis with one of Beeper's own apps, and getting the backup key from it. [Beeper's guide][verify] describes this between its apps.
- Two accounts on one network.
- Whether Beeper drops a repeated transaction id.
- That a network's own app removes a message deleted here, or shows a poll or vote made here. Beeper's apps did.
- Changing the disappearing timer on networks other than WhatsApp.
- Edits on Instagram, which the bridge didn't confirm.

[bbctl]: https://github.com/beeper/bridge-manager
[booplet]: https://github.com/jonmast/booplet/blob/eeaf8dac18/docs/research/02-beeper-protocol.md
[fern]: https://github.com/fernandomema/beeper-client/blob/4eb8b3af3c/core/src/actions.rs
[gm]: https://github.com/mautrix/gmessages/blob/9c9295b99c3d9335878292286f6d8a11db81f003/pkg/connector/chatinfo.go
[gm-caps]: https://github.com/mautrix/gmessages/blob/9c9295b99c3d9335878292286f6d8a11db81f003/pkg/connector/capabilities.go
[go-account]: https://github.com/mautrix/go/blob/2c867a290cd2/event/accountdata.go
[go-beeper]: https://github.com/mautrix/go/blob/2c867a290cd2/event/beeper.go
[go-caps]: https://github.com/mautrix/go/blob/2c867a290cd2/event/capabilities.d.ts
[go-create]: https://github.com/mautrix/go/blob/355b87e813fe9f407415985b6a44cc498dcc1f8e/bridgev2/provisionutil/creategroup.go
[go-events]: https://github.com/mautrix/go/blob/2c867a290cd2/event/events.go
[go-invite]: https://github.com/mautrix/go/blob/2c867a290cd2/bridgev2/matrixinvite.go
[go-message]: https://github.com/mautrix/go/blob/2c867a290cd2/event/message.go
[go-network]: https://github.com/mautrix/go/blob/355b87e813fe9f407415985b6a44cc498dcc1f8e/bridgev2/networkinterface.go
[go-poll]: https://github.com/mautrix/go/blob/2c867a290cd2/event/poll.go
[go-portal]: https://github.com/mautrix/go/blob/2c867a290cd2/bridgev2/portal.go
[go-provisioning]: https://github.com/mautrix/go/blob/355b87e813fe9f407415985b6a44cc498dcc1f8e/bridgev2/matrix/provisioning.go
[go-requests]: https://github.com/mautrix/go/blob/2c867a290cd2/requests.go
[go-state]: https://github.com/mautrix/go/blob/2c867a290cd2/event/state.go
[go-type]: https://github.com/mautrix/go/blob/2c867a290cd2/event/type.go
[groupme-caps]: https://github.com/beeper/groupme/blob/8b695d6621f71e7abdadb4e3f4960cb50c0cb741/pkg/connector/capabilities.go
[ig-caps]: https://github.com/mautrix/meta/blob/fcd011b4fe660b27dc3b0745b7f8d01a2eed8d68/pkg/igconnector/capabilities.go
[li-caps]: https://github.com/mautrix/linkedin/blob/095f58151772ab01d95379c51228a4860954d2d9/pkg/connector/capabilities.go
[line-caps]: https://github.com/beeper/line/blob/8391c3b9485200676f18091bc370bac4eaf01185/pkg/connector/connector.go
[matrix-chats]: https://help.beeper.com/en_US/quick-references/using-matrix-chats-in-beeper
[meta-caps]: https://github.com/mautrix/meta/blob/fcd011b4fe660b27dc3b0745b7f8d01a2eed8d68/pkg/connector/capabilities.go
[msc3245]: https://github.com/matrix-org/matrix-spec-proposals/pull/3245
[msc3381]: https://github.com/matrix-org/matrix-spec-proposals/pull/3381
[msc4095]: https://github.com/matrix-org/matrix-spec-proposals/pull/4095
[msc4571]: https://github.com/matrix-org/matrix-spec-proposals/pull/4571
[mx-avatar]: https://spec.matrix.org/v1.13/client-server-api/#mroomavatar
[mx-encrypted]: https://spec.matrix.org/v1.13/client-server-api/#extensions-to-mroommessage-msgtypes
[mx-html]: https://spec.matrix.org/v1.13/client-server-api/#mroommessage-msgtypes
[mx-image]: https://spec.matrix.org/v1.13/client-server-api/#mimage
[mx-location]: https://spec.matrix.org/v1.13/client-server-api/#mlocation
[mx-push]: https://spec.matrix.org/v1.13/client-server-api/#put_matrixclientv3pushrulesglobalkindruleid
[mx-mentions]: https://spec.matrix.org/v1.13/client-server-api/#user-and-room-mentions
[mx-receipts]: https://spec.matrix.org/v1.13/client-server-api/#receipts
[mx-sas]: https://spec.matrix.org/v1.13/client-server-api/#short-authentication-string-sas-verification
[mx-sticker]: https://spec.matrix.org/v1.13/client-server-api/#sticker-messages
[mx-tags]: https://spec.matrix.org/v1.13/client-server-api/#room-tagging
[mx-threads]: https://spec.matrix.org/v1.13/client-server-api/#threading
[mx-types]: https://spec.matrix.org/v1.13/client-server-api/#types
[rs]: https://github.com/pythoncrazy/beeper-rs/blob/7e86677d4c/crates/beeper-core/src/matrix.rs
[samtal]: https://github.com/hanthor/samtal/blob/9d613438f006afa46d88da8dd221daa215eddefa/app/src/main/java/dev/send/matrix/Beeper.kt
[slack-caps]: https://github.com/mautrix/slack/blob/a45ed0ac65fcde8566f03e7c2d259c18dffb405e/pkg/connector/capabilities.go
[wa-caps]: https://github.com/mautrix/whatsapp/blob/a9431b77bcd0c920e078443065581a9c0191d645/pkg/connector/capabilities.go
[tg-delete]: https://github.com/mautrix/telegram/blob/f146444f23545ea710c4313edae94b1ab95dad1b/pkg/connector/chatinfo.go
[si-delete]: https://github.com/mautrix/signal/blob/1787a9fd7377b4da8efe6735de24fe520258584b/pkg/connector/groupinfo.go
[tg-members]: https://github.com/mautrix/telegram/commit/3cb70ae747c7591b8151c45c19e4d21b175990f5
[tg-view]: https://github.com/mautrix/telegram/blob/f146444f23545ea710c4313edae94b1ab95dad1b/pkg/connector/handlematrix.go
[tg-caps]: https://github.com/mautrix/telegram/blob/f146444f23545ea710c4313edae94b1ab95dad1b/pkg/connector/capabilities.go
[si-caps]: https://github.com/mautrix/signal/blob/1787a9fd7377b4da8efe6735de24fe520258584b/pkg/connector/capabilities.go
[si-html]: https://github.com/mautrix/signal/blob/1787a9fd7377b4da8efe6735de24fe520258584b/pkg/msgconv/matrixfmt/html.go
[synapse]: https://github.com/beeper/synapse/blob/8706c0d909/synapse/rest/client/account_data.py
[unisend]: https://github.com/unisic/unisend/blob/579e1a6024/docs/parity.md
[wa-avatar]: https://github.com/mautrix/whatsapp/blob/a9431b77bcd0c920e078443065581a9c0191d645/pkg/connector/directmedia.go
[wa-contact]: https://github.com/mautrix/whatsapp/blob/a9431b77bcd0c920e078443065581a9c0191d645/pkg/msgconv/wa-contact.go
[wa-from]: https://github.com/mautrix/whatsapp/blob/a9431b77bcd0c920e078443065581a9c0191d645/pkg/msgconv/from-matrix.go
[wa-location]: https://github.com/mautrix/whatsapp/blob/a9431b77bcd0c920e078443065581a9c0191d645/pkg/msgconv/wa-location.go
[wa-poll]: https://github.com/mautrix/whatsapp/blob/a9431b77bcd0c920e078443065581a9c0191d645/pkg/msgconv/wa-poll.go
[x-caps]: https://github.com/mautrix/twitter/blob/3e9e60101d960f4e64c16d99a9d9293725896740/pkg/connector/capabilities.go
[verify]: https://help.beeper.com/en_US/quick-references/how-to-verify-a-beeper-app
