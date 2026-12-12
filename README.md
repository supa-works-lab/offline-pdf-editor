# Offline PDF Editor

A Chrome extension (Manifest V3) that views, edits, annotates, fills, signs, merges, splits, compresses, OCRs, redacts and password-protects PDFs **entirely on the user's device**. No document, page or byte is uploaded anywhere.

Free and open source under the **GNU Affero General Public License v3.0** (see [LICENSE](LICENSE)). Every feature is free. Once a year the start screen asks, in a small dismissible card, for a pay-what-you-want donation.

## Features

| Feature | Engine |
|---|---|
| Start screen with local-mode pitch, Open and Make-default buttons | – |
| Viewer: open files, search, zoom, rotate, thumbnails, recent files | pdf.js (Apache-2.0) |
| Open PDF links in Offline PDF Editor instead of Chrome's viewer (opt-in) | content script + pdf.js |
| **Edit the PDF's own text in place**: click a line, retype it. Reuses the original embedded font when it has the glyphs; otherwise the closest standard font; Greek, Cyrillic and Chinese/Japanese/Korean via an embedded, subset Unicode font | own content-stream engine + pdf-lib + MuPDF |
| **Move or delete existing images** (deleted image data leaves the file) | own content-stream engine + pdf-lib |
| Tools panel in the editor, applied to the open PDF with undo: rotate, delete, organise, insert, extract, split, remove metadata | pdf-lib in a Web Worker |
| **True redaction**: text, images and vector art under the boxes are deleted from the content; the rest of the page stays selectable text | MuPDF (AGPL-3.0) |
| **Password protection** (AES-256, optional no-copy / no-print), open protected PDFs | MuPDF |
| **Clean up**: drop unused objects, merge duplicates, subset fonts, recompress streams | MuPDF |
| Highlight, text, freehand drawing, images, drawn or typed signatures | pdf.js annotation editor |
| Fill and save AcroForm forms | pdf.js |
| Merge, reorder, rotate, delete pages; split; images to PDF | pdf-lib (MIT) in a Web Worker |
| Compress (recompresses images, keeps text as text) | pdf-lib + OffscreenCanvas in a Web Worker |
| PDF to PNG/JPG/WebP; extract embedded images | pdf.js |
| OCR to searchable PDF (English, best effort) | Tesseract.js (Apache-2.0) |
| Batch: compress, OCR, PDF to images or merge many files to a ZIP | all of the above |

MuPDF (about 10 MB of WebAssembly) ships inside the extension and is loaded by the PDF worker only the first time a MuPDF tool is used. Drafts and recent files live in the Origin Private File System; saved signatures in `chrome.storage.local`. Neither syncs.

## Build and load

```bash
npm install
npm run build          # writes dist/
npm run package        # writes offline-pdf-editor.zip for the Web Store
npm test               # unit tests + end-to-end tests in headless Chrome (needs Chrome at /usr/bin/google-chrome)
```

Load `dist/` with **chrome://extensions → Developer mode → Load unpacked**.

Set `"repository"` in `package.json` (or `SOURCE_URL=... npm run build`) so the start screen links to the public source code, as the AGPL expects for distributed copies.

## Yearly pay-what-you-want

- A small **Donate** button sits in the header of every page and opens the donation page in a tab.
- The card appears **only on the start screen**, never while a document is open.
- First shown after **21 days** since install and at least **5 opened documents**; after that, at most once a year.
- Suggested amounts (from `donation.config.json`) plus **Other** and **Not now**. "Not now" or picking an amount hides it for 365 days.
- After a donation, the donation site's thank-you page hands a signed **supporter token** to the extension with `chrome.runtime.sendMessage(ext, { type: 'offlinepdf:supporter', token })`. Chrome delivers it only from the single origin in `externally_connectable`. The extension verifies the Ed25519 signature offline and hides the card until the token's `exp` (one year). Tokens can also be pasted in Settings → Support.
- The extension never contacts the donation site; it only opens it in a tab when the user picks an amount. The reminder state (install date, opened-documents count capped at 5, snooze date, supporter token; under 1 KB, no document data) is kept in `chrome.storage.sync` with a local copy, so it survives reinstalls and follows the user's Chrome profile when Chrome Sync is on.

**Configure** in `donation.config.json`: `origin`, `donateUrl`, `currency`, `amounts`, `suggested`. Or at build time: `DONATE_ORIGIN=... DONATE_URL=... npm run build`.

**Tokens** are `base64url(JSON payload).base64url(Ed25519 signature)` with payload `{ v, typ: "supporter", iat, exp, name?, ref? }`, verified against `PUBLIC_KEY_B64` in `src/lib/supporter.js`.

```bash
npm run make-token -- --name Jane                    # 365-day token, e.g. for a bank-transfer donation
npm run make-token -- --new-keypair keys/prod        # production key pair; paste the public key into supporter.js
```

**Example donation site** in `examples/donation-site/`: a pay-what-you-want page, `POST /api/checkout`, a thank-you page that fetches the token from `POST /api/token` and hands it to the extension. The payment provider is pluggable (`providers.mjs`): `demo` (no money moves), `stripe` (Checkout with a custom amount, verified by looking the session up) and `link` (any hosted payment link, confirmed by an HMAC-signed webhook). Add Paddle, PayPal, Open Collective or GitHub Sponsors with the same three functions.

```bash
DONATE_ORIGIN=http://localhost:8080 DONATE_URL=http://localhost:8080/donate npm run build
node examples/donation-site/server.mjs                                  # demo mode
PROVIDER=stripe STRIPE_SECRET_KEY=sk_... node examples/donation-site/server.mjs
```

The development signing key (`keys/dev-private.pem`) is not committed. Generate your own with `--new-keypair`, put the printed public key in `src/lib/supporter.js`, and point `SUPPORTER_PRIVATE_KEY` at the new `private.pem`.

## Layout

```
src/manifest.json          permissions + CSP (see SECURITY.md)
src/background.js          opens the viewer; takeover registration (opt-in); supporter-token hand-off
src/content/takeover.js    re-reads a PDF the tab is showing and hands it to the viewer frame
src/pages/viewer.*         viewer/editor (pdf.js PDFViewer + annotation editor, tools panel, redaction, passwords)
src/pages/tools.*          multi-file and batch tools
src/pages/options.*        takeover toggle, support, stored data, about
src/lib/pdfops.worker.js   PDF worker: pdf-lib operations, and MuPDF loaded on demand
src/lib/muops.js           MuPDF operations: redaction, protect/unlock, clean-up, Unicode text
src/lib/contentedit.js     content-stream tokenizer/interpreter for text and image editing
src/lib/raster.js          rendering-based operations (to images, OCR, image extraction)
src/lib/supporter.js       yearly donation card and offline supporter-token check
src/lib/netlog.js          in-app network log
examples/donation-site/    example pay-what-you-want site with pluggable payment providers
scripts/                   supporter-token issuing (issue-token.mjs, make-token.mjs), icons
test/unit-*.mjs            unit tests: text/image editing, MuPDF operations, a Chrome-generated PDF
test/e2e.mjs               end-to-end checks in headless Chrome
test/screens.mjs           screenshots of the start screen, viewer and tools
```

## Known limits

- **Text editing** replaces the selected run of text (as pdf.js groups it, usually a line or a phrase) at the same baseline, size, colour and angle; the rest of the paragraph does not reflow. The original font is reused when its embedded glyphs cover the new text (looked up through its ToUnicode map); subset fonts often lack letters that were not in the document, in which case the closest standard font (Helvetica, Times or Courier, bold/italic matched) or, for non-Western text, an embedded Unicode font is used. Right-to-left scripts (Hebrew, Arabic) and Indic scripts are not supported yet, because no font for them is bundled; the editor says so. Text inside Form XObjects and Type0 fonts with non-Identity CMaps cannot be edited yet.
- **Image editing** moves or deletes image placements drawn directly in the page; images inside Form XObjects are not reachable yet. No resize handles yet.
- **Redaction** removes whole glyphs whose box overlaps the marked area; images under a box have the covered pixels blanked; vector art fully covered by a box is removed. Metadata is stripped from the redacted file.
- **Passwords**: opening a protected file decrypts a working copy in memory; saving puts the same password (or restrictions) back. A password set in the panel is applied when the file is saved or downloaded.
- Compression recompresses RGB and greyscale images. CMYK, indexed and masked images are left as they are.
- OCR ships English only (about 3 MB). More languages are a matter of bundling more `.traineddata.gz` files.
- No certificate (PKI) signatures yet.
- PDF-link takeover needs the optional "access to all sites" permission, which Chrome asks for when the user switches it on.

## Licence

Copyright (C) 2026 the Offline PDF Editor contributors. This program is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY. See [LICENSE](LICENSE).

Bundled third-party code keeps its own licence: MuPDF (AGPL-3.0, Artifex Software), pdf.js and Tesseract.js (Apache-2.0), pdf-lib and fflate (MIT), Lucide (ISC). The full texts are in `THIRD_PARTY_LICENSES.txt` inside the built extension.
