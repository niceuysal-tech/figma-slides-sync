# Slides Sync — Figma Plugin

Update images in a Google Slides deck straight from Figma. Link a Figma frame (or
a screenshot/PNG) to an image on a slide, then click **Sync Now** — the artwork is
re-exported and the slide image is replaced in place. Links are remembered, so
updating a deck after a design change is one click.

---

## For designers — install and use

Setup is just install and sign in. The Google and backend configuration is already
baked into the plugin.

> You need to sign in with your **Just Eat Takeaway Google account** (the app is
> internal to the JET workspace). Personal Gmail accounts can't sign in.

### Install

1. Download the plugin: [repo ZIP](https://github.com/niceuysal-tech/figma-slides-sync/archive/refs/heads/main.zip), then unzip it.
2. In the Figma **desktop app**, go to **Plugins → Development → Import plugin from manifest**.
3. Select `manifest.json` from the unzipped folder.

(Development plugins only run in the Figma desktop app, not the browser version.)

### Sign in (once)

1. Open the plugin: **Plugins → Development → Slides Sync**.
2. Flip the connect toggle on → a browser tab opens Google sign-in.
3. Approve with your JET account. The page copies a short **code** to your clipboard.
4. Paste the code into the plugin and click **Connect**.

You only do this once — the plugin keeps you signed in and refreshes access
silently in the background.

### Sync a deck

1. Pick a deck from **Recent Presentations** at the top, or paste a Google Slides URL.
2. Select the frames or images you want to push — they appear in the left panel.
3. Click a frame on the left, then click the slide image you want it to replace
   (a green outline means it's linked).
4. Click **Sync Now**. The linked images update in Google Slides.

Links are saved per deck, so next time just open the deck and click **Sync Now**.

### Tips

- Both Figma **frames** and standalone **images/screenshots** can be synced.
- The selection boxes sit directly on each slide image so you can see what you're linking.
- New slides you add in Google Slides are picked up automatically when you return
  to the plugin (there's also a manual refresh button).
- Images are scaled to fill the existing image's box (`CENTER_CROP`), so masks and
  mockup frames line up. Non-rectangular shape masks applied inside Slides can't be
  preserved by Google's API — for those, apply the mask in Figma and export the
  finished image.

---

## For the maintainer — how it works

The plugin talks to Google directly for Slides/Drive, and uses a small Cloudflare
Worker as (a) an image relay and (b) an OAuth token backend.

### Why the Worker

- **Image relay:** `replaceImage` needs a publicly fetchable image URL. JET Workspace
  blocks public Drive sharing and Zscaler blocks file-sharing sites, so exported PNGs
  are POSTed to the Worker, which stores them briefly in KV and serves a public URL
  that Google can fetch.
- **OAuth backend:** the Worker holds the client secret and exchanges/refreshes tokens,
  which enables long-lived sign-in (refresh tokens) that a browser-only flow can't do.

### Auth flow

Authorization-code flow with refresh tokens:

1. Plugin opens Google sign-in (`response_type=code`, `access_type=offline`).
2. `redirect.html` (GitHub Pages) surfaces the `?code` for the user to paste.
3. Plugin sends the code to the Worker `/auth/exchange`, which returns an access token
   **+ refresh token**.
4. The refresh token is stored in Figma `clientStorage`; when the access token expires,
   the plugin calls `/auth/refresh` silently.

The Google OAuth app is set to **Internal** in the JET workspace, which gives
long-lived refresh tokens with no verification (JET accounts only).

### Backend configuration

Cloudflare Worker `slides-sync` (`https://slides-sync.niceuysal.workers.dev`):

| Binding / variable | Purpose |
|--------------------|---------|
| `IMAGES` (KV namespace) | temporary image storage (10-min TTL) |
| `UPLOAD_SECRET` | bearer secret the plugin uses for all Worker calls |
| `GOOGLE_CLIENT_ID` | OAuth client ID |
| `GOOGLE_CLIENT_SECRET` | OAuth client secret (encrypted) |

Worker endpoints: `POST /upload`, `GET /img/<id>.png`, `POST /auth/exchange`,
`POST /auth/refresh`, `GET /` (health check). All POST endpoints require
`Authorization: Bearer <UPLOAD_SECRET>`.

The plugin's hardcoded config (client ID, redirect URI, Worker URL, Worker secret)
lives in the `CONFIG` object in `ui.html`.

### Updating the plugin for the team

1. Edit the files, commit, and push to this repo.
2. Teammates re-download the ZIP and re-import the manifest.
3. If `redirect.html` or `worker.js` changed, redeploy them (GitHub Pages serves
   `redirect.html` automatically on push; paste `worker.js` into the Cloudflare
   editor and **Deploy**).

---

## File overview

| File | Purpose |
|------|---------|
| `manifest.json` | Figma plugin config + network allow-list |
| `code.js` | Plugin main thread — selection, frame export, clientStorage |
| `ui.html` | Plugin UI — OAuth, deck picker, linking, sync logic |
| `redirect.html` | OAuth callback page (hosted on GitHub Pages) |
| `worker.js` | Cloudflare Worker — image relay + OAuth token backend |
