# Security and privacy

Beepette has not had a professional security audit.

## Reporting a vulnerability

Email [security@beepette.app](mailto:security@beepette.app) privately with the impact and steps to reproduce. Use invented data. Never include a real token, recovery key or message.

Only the latest version on the `main` branch gets fixes.

## Who you trust

- **Beeper.** Beepette is a Matrix client for Beeper's server. Beeper sees what it sees from any client, including metadata, reactions and who you talk to. Messages also pass through the bridges that connect each network.
- **Whoever serves the page.** A web app can be changed by its host at any time, and that code could read everything. Run it from a copy you have checked, or use a host you trust.
- **Your browser and device.** An extension with access to the page, or malware on the device, can read what you can.

## What leaves your browser

- Every Matrix request passes through one allow-list, `src/matrix/guard.ts`. Anything not listed is refused. Until you verify the browser, it can't send messages or change chats.
- The content security policy limits fetches and beacon reports to its own origin, Beeper's homeserver, the storage hosts that Beeper redirects downloads to, and KLIPY where GIF search is on.
- In a new chat, a number, username or name is only looked up on the network you pick, which then learns what you typed. Your contacts there are read from its bridge when you open **New chat**, and aren't saved.
- Opening the **GIFs** tab contacts [KLIPY](https://klipy.com/support/privacy-policy), which sees your IP address, what you search for and which GIFs load. It isn't told who you are or which chat you are in. A copy of Beepette built without a KLIPY key has no such tab.
- Links, previews and maps never load from a third party by themselves. A link opens only when you click it.
- On beepette.app, Cloudflare inserts its [Web Analytics script](https://developers.cloudflare.com/web-analytics/get-started/rum-beacon/) from `static.cloudflareinsights.com`. It runs with the same page access as the app and reports visits and performance to `/cdn-cgi/rum`. Beepette supplies no chat or account data to the script.
- The hosted app reports fault categories and build revisions. Browser policy reports can include URLs. The monitoring Worker discards the raw reports and keeps only categories, build, browser family and major version, OS family and timing. No message text, account identifiers or exception details go into alerts. Cloudflare processes request metadata and monitors scripts.
- On beepette.app, **Help improve Beepette** is on by default, unless your browser sends [Global Privacy Control](https://globalprivacycontrol.org/). Turn it off at sign-in or in **Settings → Data and privacy**. Clearing site data resets the choice. The choice applies to this browser across accounts. While signed in, participating pages send feature names, counts and first-use flags for the UTC day. No search terms, messages, account data or visitor identifiers are included. Cloudflare receives request metadata. The Worker stores only daily sums for 90 days and does not log batches. Turning sharing off discards pending counts. Contributions already summed cannot be singled out for removal.
- The encryption library's logging is switched off, because it includes chat ids.

[docs/protocol.md](docs/protocol.md#permitted-requests) lists the permitted requests.

## Encryption

Beepette uses the encryption in matrix-js-sdk and implements none of its own for messages. A chat that is encrypted never gets an unencrypted message.

Encrypted files must pass an integrity check before they are shown. Files in Beeper's newer FLOE format are decrypted by `src/matrix/floe.ts`, which uses the browser's own AES-GCM and HMAC and is tested against the official test vector.

Your password is used once to sign in. To verify the browser, compare emojis with another device or enter your recovery key. If older messages stay locked after comparing emojis, the recovery key unlocks them. Neither the password nor the recovery key is saved. Compare the emojis carefully: if they differ, someone may be between the two devices. Beepette only starts a comparison when you ask it to, and never answers one from elsewhere.

Matrix does not encrypt reactions, chat names or membership, so Beeper's server can read them.

A message that arrives unencrypted in an encrypted chat is marked "Not encrypted", because Beeper's server could have written it in anyone's name. An unencrypted edit of an encrypted message is ignored.

## Data stored in the browser

| Data                                                                            | Protection                                                                     |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Session, chats, search index, drafts, unsent messages and their files, pictures | Encrypted with AES-GCM under a random data key                                 |
| Encryption library's database                                                   | Encrypted with a key derived from the same data key. Ids of known users aren't |
| Interface settings, such as theme, list width and which networks notify         | Not encrypted                                                                  |
| Received files                                                                  | Kept in memory only, unless you save them                                      |

**Signing out** deletes all of it, except whether to share feature counts. **If Beeper ends the session**, for example because you removed the device named Beepette from your account, Beepette deletes the chats, pictures and search index as soon as it learns of it. It keeps what you wrote and hadn't sent, with the names of those chats, and the encryption library's database, until you sign in again. A browser that is closed or offline can't learn of it, so its data stays until Beepette next connects there.

**Without a passphrase**, the key sits in the same browser profile as the data. This does little against someone who can use or copy that profile. The passphrase is off by default, because the device's own sign-in protects the browser profile for most people.

**With a passphrase**, the data key is encrypted with a key derived from it (PBKDF2-SHA-256, 600,000 rounds). Limits to know about:

- Setting or changing the passphrase doesn't change the data key, and a browser may leave an older, unprotected copy of it on the disk. To get a new key, sign out and in again.
- A forgotten passphrase can't be recovered. You sign in and verify again.
- It protects a closed or locked Beepette, not one that is open.

The search index can be deleted by itself in the settings. A browser may leave traces of deleted data on the disk, still encrypted.

## Received content

Message HTML is parsed in a detached document, reduced to an allow-list of tags, and drawn as React elements. It is never inserted into the page. A link whose text names a different site shows its real destination. Received files are never opened in the page, apart from known image, audio and video types, and contact cards, which are read as data.

## Files you send

Beepette removes the capture location from JPEG, PNG, WebP, HEIC, AVIF, MP4 and MOV files. If a file may hold a location that it can't reach, as TIFF and most raw photos do, it warns you before you send.

These keep their location without a warning: other formats; the video inside a JPEG motion photo; and places written into subtitles, as some drones do.

In an encrypted chat, Beeper's server learns an upload's size and time, but not its name, type or contents.

## Hosting a copy

Serve it over HTTPS only, with the headers that [docs/self-hosting.md](docs/self-hosting.md#your-own-web-server) lists. A page can't forbid being framed by another site through its own markup, so the server has to.
