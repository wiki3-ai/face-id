# face-id

Single-page, mobile-first on-device identity check demo for veterans crisis assistance. It runs face enrollment and verification entirely in-browser with `face-api.js@0.22.2`, stores only descriptors in IndexedDB, supports local export/import JSON, and includes a PWA shell with offline caching.

## Quick start

1. Download model weights into `/models`:

```bash
./scripts/download-models.sh
```

2. Serve this repository over HTTPS static hosting (for local checks you can use any static server). Deploy directly to GitHub Pages by publishing the repository root; the app is self-contained (`index.html`, `app.js`, `manifest.json`, `sw.js`, `/models`).

Demo enrollment passcode is `1234` (demo-only hardcoded hash; see `TODO-PROD` note in `app.js`).
