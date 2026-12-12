# Offline PDF Editor

A Chrome extension (Manifest V3) that views, annotates, fills, signs, merges, splits, compresses, OCRs and redacts PDFs **entirely on the user's device**. No document, page or byte is uploaded anywhere.

## Features

| Feature | Tier | Engine |
|---|---|---|
| Start screen with local-mode pitch, Open and Make-default buttons | Free | – |
| Viewer: open files, search, zoom, rotate, thumbnails, recent files | Free | pdf.js (Apache-2.0) |
| Open PDF links in Offline PDF Editor instead of Chrome's viewer (opt-in) | Free | content script + pdf.js |
| **Edit the PDF's own text in place**: click a line, retype it | Free | own content-stream engine + pdf-lib |
| **Move or delete existing images** (deleted image data leaves the file) | Free | own content-stream engine + pdf-lib |
| Tools panel in the editor, applied to the open PDF with undo: rotate, delete, organise, insert, extract, split, remove metadata | Free | pdf-lib in a Web Worker |
| Highlight, text, freehand drawing, images, drawn or typed signatures | Free | pdf.js annotation editor |
| Fill and save AcroForm forms | Free | pdf.js |
| Merge, reorder, rotate, delete pages; split; images to PDF | Free (5 files / 50 pages / 20 images per job) | pdf-lib (MIT) in a Web Worker |
| Compress (recompresses images, keeps text as text) | Pro | pdf-lib + OffscreenCanvas in a Web Worker |
| PDF to PNG/JPG/WebP | Pro | pdf.js |
| Extract embedded images (PNG, any colour space or filter) | Pro | pdf.js |
| OCR to searchable PDF (English, best effort) | Pro | Tesseract.js (Apache-2.0) |
| True redaction (marked pages are flattened; underlying text is removed) | Pro | pdf.js + pdf-lib |
| Batch: compress, OCR, PDF to images or merge many files to a ZIP | Pro | all of the above |
| Offline licence keys (Ed25519), subscription expiry with one-click renewal | – | WebCrypto |

Drafts and recent files live in the Origin Private File System; saved signatures in `chrome.storage.local`. Neither syncs.

## Build and load

```bash
npm install
npm run build          # writes dist/
npm run package        # writes offline-pdf-editor.zip for the Web Store
npm test               # end-to-end tests in headless Chrome (needs Chrome at /usr/bin/google-chrome)
```

Load `dist/` with **chrome://extensions → Developer mode → Load unpacked**.

## Trial and plans

On first install the extension stores a trial start date (on the device only) and every feature is unlocked for **90 days** with no key. During the trial nothing is promoted: no PRO badges, no upgrade prompts, no Get Pro button. When it ends, the free plan applies (caps on page tools; Pro tools gated) and the PRO badges and a **Get Pro** button appear. A valid licence key always takes precedence. The trial is local only, so reinstalling resets it; that is the cost of having no server.

## Licences (Pro)

Keys are `base64url(JSON payload).base64url(Ed25519 signature)`, verified offline against the public key in `src/lib/license.js`. Subscription keys carry `exp` (default 35 days); perpetual keys have none.

**Renewal flow.** From 7 days before `exp` (and after it), the viewer, tools and settings show a **Renew** button. It opens `renewUrl?ext=<extension id>` in a new tab. After the user signs in or pays there, the page calls `chrome.runtime.sendMessage(ext, { type: 'offlinepdf:licence', key })`. Chrome delivers it only from the origin in `externally_connectable`. The extension checks the signature, rejects expired keys and keys that would shorten the licence, then stores the key. Open pages pick up the new key immediately. If the hand-off fails (another browser, or the page was opened directly), the page shows the key to paste in Settings instead.

**Configure** the licence site in `licence.config.json` (`origin`, `renewUrl`), or at build time with `LICENCE_ORIGIN=... LICENCE_RENEW_URL=... npm run build`.

```bash
node scripts/make-license.mjs --name "Customer" --email c@example.com            # 35-day subscription key
node scripts/make-license.mjs --name "Customer" --email c@example.com --perpetual
node scripts/make-license.mjs --new-keypair keys/prod                           # production key pair; paste the printed public key into license.js
```

**Example licence site** in `examples/licence-site/`: a renewal page that does the hand-off, `POST /api/licence` (issues a key for a paid-up subscription), and a Paddle Billing webhook (`/webhooks/paddle`, HMAC-verified) that records each subscription's paid-through date. Key expiry = paid-through + 3 days of grace. Without `PADDLE_WEBHOOK_SECRET` it runs in demo mode and issues keys straight away:

```bash
LICENCE_ORIGIN=http://localhost:8080 LICENCE_RENEW_URL=http://localhost:8080/renew npm run build
node examples/licence-site/server.mjs      # then click Renew in the extension
```

Production still needs real sign-in (session cookie) in place of the demo email field, and a database in place of the in-memory map.

The development signing key (`keys/dev-private.pem`) is not committed. To issue your own test keys, run `--new-keypair keys/dev`, put the printed public key in `src/lib/license.js`, and point `LICENCE_PRIVATE_KEY` at the new `private.pem`. Before release, do the same with a production key pair kept only on the licence site.

## Layout

```
src/manifest.json          permissions + CSP (see SECURITY.md)
src/background.js          opens the viewer; registers the takeover script only when the user opts in
src/content/takeover.js    re-reads a PDF the tab is showing and hands it to the viewer frame
src/pages/viewer.*         viewer/editor (pdf.js PDFViewer + annotation editor, signatures, redaction)
src/pages/tools.*          page tools and Pro tools
src/pages/options.*        takeover toggle, licence, stored data
src/lib/pdfops.worker.js   pdf-lib operations (merge, split, images, compress) off the main thread
src/lib/raster.js          rendering-based operations (to images, OCR, redaction)
src/lib/license.js         offline licence check and free caps
src/lib/netlog.js          in-app network log
examples/licence-site/     example renewal page, key issuing, Paddle webhook
scripts/                   key issuing (issue-license.mjs), CLI, icons
src/lib/contentedit.js     content-stream tokenizer/interpreter for text and image editing
test/unit-*.mjs            unit tests for text/image editing (incl. a Chrome-generated PDF)
test/e2e.mjs               52 end-to-end checks
test/screens.mjs           screenshots of the start screen, viewer and tools
```

## Known limits (MVP)

- **Text editing** replaces the selected run of text (as pdf.js groups it, usually a line or a phrase). The original glyphs are removed from the content stream (spacing of the rest of the line is preserved) and the new text is drawn at the same baseline, size, colour and angle in the closest of the 14 standard PDF fonts (Helvetica, Times or Courier, bold/italic matched from the font name). So the font can differ from the original, characters are limited to Western European (WinAnsi), and the rest of the line does not reflow if the new text is longer or shorter. Text inside Form XObjects and Type0 fonts with non-Identity CMaps cannot be edited yet; the editor says so.
- **Image editing** moves or deletes image placements drawn directly in the page; images inside Form XObjects are not reachable yet. No resize handles yet.

- Redaction flattens the whole marked page to an image (200 dpi). Text elsewhere on that page stops being selectable; run OCR afterwards if needed. Form fields are not carried into a redacted copy.
- Compression recompresses RGB and greyscale images. CMYK, indexed and masked images are left as they are.
- OCR ships English only (about 3 MB). More languages are a matter of bundling more `.traineddata.gz` files.
- No password protection or certificate signatures yet (planned Pro features).
- PDF-link takeover needs the optional "access to all sites" permission, which Chrome asks for when the user switches it on.
