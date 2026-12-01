# Slides Sync — Handover / Account Transfer Guide

This document explains every account and service the plugin depends on, and how to
recreate them under **new accounts** (e.g. moving from a personal setup to a JET /
team-owned setup, or handing the project to another maintainer).

Read it top to bottom once before starting — the pieces reference each other.

---

## 1. What the plugin is made of

| Piece | Where it lives today | What it does |
|-------|----------------------|--------------|
| Plugin source | GitHub repo `niceuysal-tech/figma-slides-sync` | The Figma plugin (`manifest.json`, `code.js`, `ui.html`) + `redirect.html` + `worker.js` |
| OAuth redirect page | GitHub **Pages** on the same repo | Serves `redirect.html` so Google can hand back the sign-in `code` |
| Cloudflare Worker `slides-sync` | Personal Cloudflare account | (a) image relay to a public URL Google can fetch, (b) OAuth token exchange/refresh |
| R2 bucket `slides-sync-images` | Same Cloudflare account | Strongly-consistent image storage (1-day lifecycle rule) |
| Google OAuth client | Google Cloud project `my-figma-plugin-502014` (JET work account) | The sign-in identity; audience set to **Internal** (JET accounts only) |

There are **four config values** the plugin needs, all hardcoded in the `CONFIG`
object in `ui.html`:

```js
const CONFIG = {
  clientId:     '…apps.googleusercontent.com',   // Google OAuth client ID
  redirectUri:  'https://<gh-user>.github.io/figma-slides-sync/redirect.html',
  workerUrl:    'https://slides-sync.<cf-subdomain>.workers.dev',
  workerSecret: '…'                               // shared bearer secret, plugin ↔ Worker
};
```

And the Worker needs **four** values (Cloudflare → Worker → Settings → Variables):

| Name | Type | Notes |
|------|------|-------|
| `IMAGES` | **R2 bucket binding** | must be R2, NOT a KV namespace |
| `UPLOAD_SECRET` | Variable (plaintext ok) | must equal `workerSecret` in `ui.html` |
| `GOOGLE_CLIENT_ID` | Variable | same as `clientId` |
| `GOOGLE_CLIENT_SECRET` | **Secret (encrypted)** | from the Google OAuth client — never commit this |

---

## 2. Transfer steps

### A. GitHub repo

Either:
- **Transfer** the repo to the new owner (Settings → General → Transfer ownership), or
- **Fork / re-create** a repo and push the files there.

If the GitHub **username changes**, the `redirectUri` changes too (it's
`https://<new-user>.github.io/figma-slides-sync/redirect.html`) — update `CONFIG`
in `ui.html` and the Google OAuth client's authorized redirect URI to match.

Enable **GitHub Pages**: repo → Settings → Pages → Source = `main` branch, root.
Confirm `https://<user>.github.io/figma-slides-sync/redirect.html` loads.

### B. Cloudflare Worker + R2

1. In the new Cloudflare account: **Workers & Pages → Create → Worker**, name it
   `slides-sync` (the subdomain becomes part of `workerUrl`).
2. **Storage & databases → R2** → enable R2 (needs a card on file; stays $0 at this
   usage) → **Create bucket** `slides-sync-images` (Automatic location, Standard class).
3. Bucket → **Settings → Object lifecycle rules** → delete objects after **1 day**.
4. Worker → **Settings → Bindings → Add binding → R2 bucket**: variable name `IMAGES`,
   bucket `slides-sync-images`. (If an `IMAGES` KV binding exists, delete it first —
   a KV binding here gives an empty `content-length: 0` image body.)
5. Worker → **Settings → Variables**: add `UPLOAD_SECRET`, `GOOGLE_CLIENT_ID`
   (plaintext), and `GOOGLE_CLIENT_SECRET` (**Encrypt**).
6. Paste `worker.js` into the Worker editor and **Deploy**.

### C. Google OAuth client

1. In the target Google Cloud project: **APIs & Services → Credentials → Create
   credentials → OAuth client ID → Web application**.
2. **Authorized redirect URI** = the GitHub Pages `redirect.html` URL (step A).
3. Enable the **Google Slides API** and **Google Drive API** for the project.
4. **OAuth consent / Audience**: set to **Internal** (org-only). Internal gives
   long-lived refresh tokens with no Google verification, but only accounts in that
   Workspace can sign in. (If it must be cross-org, you'd need "Published/In
   production" + verification instead.)
5. Scopes used by the plugin: `.../auth/presentations` and
   `.../auth/drive.readonly`.
6. Create a **client secret** → copy it **once** → paste into Cloudflare as
   `GOOGLE_CLIENT_SECRET`. Put the **client ID** into both `CONFIG.clientId` and the
   Worker's `GOOGLE_CLIENT_ID`.

### D. Wire the config together

In `ui.html`'s `CONFIG`, update:
- `clientId` → new Google client ID
- `redirectUri` → new GitHub Pages URL
- `workerUrl` → new Worker URL
- `workerSecret` → pick a fresh random string; set the **same** value as
  `UPLOAD_SECRET` in the Worker

In `manifest.json`, update `networkAccess.allowedDomains` to include the new Worker
domain (and keep the Google API domains).

Commit + push. Teammates re-download the repo ZIP and re-import the manifest.

---

## 3. Verify it works (no Figma needed)

Round-trip the image relay from a terminal (replace the URL + secret):

```bash
cd "$(mktemp -d)" && head -c 20000 /dev/urandom > blob.bin
UP=$(curl -s -X POST https://slides-sync.<sub>.workers.dev/upload \
  -H "Authorization: Bearer <UPLOAD_SECRET>" \
  -H "Content-Type: application/octet-stream" --data-binary @blob.bin)
IMGURL=$(echo "$UP" | sed -n 's/.*"url":"\([^"]*\)".*/\1/p')
curl -s -o out.bin -w "HTTP %{http_code}, %{size_download} bytes\n" "$IMGURL"
cmp -s blob.bin out.bin && echo "✓ bytes match" || echo "✗ mismatch"
```

Expect `HTTP 200, 20000 bytes` and `✓ bytes match` **immediately** after upload —
that confirms the R2 binding is correct (an empty body / `content-length: 0` means
`IMAGES` is still a KV binding, not R2).

Then in Figma: open the plugin, sign in once with an account in the OAuth
Workspace, link a frame to a slide image, and **Sync Now**.

---

## 4. Known design notes

- **Why a Worker at all:** `replaceImage` needs a publicly fetchable URL. JET
  Workspace blocks public Drive sharing and Zscaler blocks file-sharing sites, so
  images are relayed through the Worker instead.
- **Why R2 not KV:** KV is eventually consistent, so Google sometimes fetched an
  image URL before the write propagated → intermittent "replaceImage: image not
  found". R2 is read-after-write consistent, which removes that failure entirely.
- **Images are replaced with `CENTER_CROP`** (fills the box, no distortion).
  Non-rectangular Slides masks can't be preserved via the API — mask in Figma and
  export the finished image instead.
- **Secrets hygiene:** the Google `GOOGLE_CLIENT_SECRET` lives only in Cloudflare as
  an encrypted secret — never commit it. If a secret is ever exposed, rotate it in
  Google Cloud and update the Cloudflare secret.

---

## 5. File overview

| File | Purpose |
|------|---------|
| `manifest.json` | Figma plugin config + network allow-list |
| `code.js` | Plugin main thread — selection, frame export, clientStorage |
| `ui.html` | Plugin UI — OAuth, deck picker, linking, sync logic, `CONFIG` |
| `redirect.html` | OAuth callback page (hosted on GitHub Pages) |
| `worker.js` | Cloudflare Worker — R2 image relay + OAuth token backend |
