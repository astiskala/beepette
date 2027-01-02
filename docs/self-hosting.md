# Hosting your own copy

The build is a folder of static files that any web server can serve. There is no backend or database to set up, and nothing is sent to beepette.app. Analytics and fault reports are off unless you turn them on.

Two things are required:

- **HTTPS.** Browsers switch off encryption on plain HTTP pages, so Beepette can't open there. The one exception is `127.0.0.1` or `localhost` on the computer that serves it.
- **The root of a hostname**, such as `https://chat.example.org/`. A subfolder doesn't work.

## Build

You need Node.js and pnpm, as the [README](../README.md#self-host) says.

```sh
pnpm install
pnpm run build
```

Serve the `dist` folder. `pnpm start` is for your own computer only: it listens on `127.0.0.1` and refuses requests for other hostnames, so don't point a reverse proxy at it.

## Your own web server

[Caddy](https://caddyserver.com) gets the certificate by itself. Change the hostname and the path:

```caddy
chat.example.org {
	root * /srv/beepette/dist
	encode
	file_server {
		hide _headers
	}
	header {
		Content-Security-Policy "frame-ancestors 'none'"
		Cross-Origin-Opener-Policy "same-origin"
		X-Content-Type-Options "nosniff"
		X-Frame-Options "DENY"
		Referrer-Policy "no-referrer"
		Permissions-Policy "camera=(), display-capture=(), payment=(), usb=(), geolocation=(self), microphone=(self)"
	}
	@page not path /assets/*
	header @page Cache-Control "no-cache"
	header /assets/* Cache-Control "public, max-age=31536000, immutable"
}
```

For another server, send the same headers. The page brings the rest of its content security policy itself. Serve `.wasm` files as `application/wasm`, and answer unknown addresses with a 404 rather than the page.

## Cloudflare

With a Cloudflare account, you can publish Beepette at a `workers.dev` address of your own. The button copies this repository to your GitHub or GitLab account, then builds and publishes the copy:

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/astiskala/beepette)

The copy doesn't follow this repository. To update it, publish a newer version from your computer under the same Worker name, or bring the changes into your copy. Its commit link in Settings → About works once you set [`repository.url`](#changed-copies).

To publish from your own computer instead:

```sh
pnpm install
pnpm run build
pnpm dlx wrangler deploy
```

Both use [wrangler.toml](../wrangler.toml), and Cloudflare reads the headers from `dist/_headers`. Add your own domain to the Worker in Cloudflare's dashboard.

For Cloudflare's automatic Web Analytics, set `BEEPETTE_CLOUDFLARE_ANALYTICS=1` when you build. Without it, the page blocks the script.

## GIF search

GIF search is off unless you build with a key from the [KLIPY Partner Panel](https://partner.klipy.com):

```sh
BEEPETTE_KLIPY_KEY=your-key pnpm run build
```

The key ends up in the page, where anyone can read it.

## Update

```sh
git pull
pnpm install
pnpm run build
```

Then publish `dist` again, or run `pnpm start`. Open pages switch to the new version when they are next loaded. Settings → About shows the commit a copy was built from. Its version number stays at the one in `package.json`, because only beepette.app numbers its releases.

Saved chats and keys belong to the address in the browser. At a new address, you sign in and verify again.

## Changed copies

If other people use a copy you changed, the [licence](../LICENSE) requires you to offer them its source. Set `repository.url` in `package.json` to your repository, and the links in the app follow. The support addresses are in `src/ui/About.tsx`.
