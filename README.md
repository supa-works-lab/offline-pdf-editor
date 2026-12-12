# Local PDF

A Chrome extension (Manifest V3) that views, annotates, fills, signs, merges, splits, compresses, OCRs and redacts PDFs **entirely on the user's device**. No document, page or byte is uploaded anywhere.

## Features

| Feature | Tier | Engine |
|---|---|---|
| Viewer: open files, search, zoom, rotate, thumbnails, recent files | Free | pdf.js (Apache-2.0) |
| Open PDF links in Local PDF instead of Chrome's viewer (opt-in) | Free | content script + pdf.js |
| Highlight, text, freehand drawing, images, drawn or typed signatures | Free | pdf.js annotation editor |
| Fill and save AcroForm forms | Free | pdf.js |
| Merge, reorder, rotate, delete pages; split; images to PDF | Free (5 files / 50 pages / 20 images per job) | pdf-lib (MIT) in a Web Worker |
| Compress (recompresses images, keeps text as text) | Pro | pdf-lib + OffscreenCanvas in a Web Worker |
| PDF to PNG/JPG/WebP | Pro | pdf.js |
| OCR to searchable PDF (English, best effort) | Pro | Tesseract.js (Apache-2.0) |
| True redaction (marked pages are flattened; underlying text is removed) | Pro | pdf.js + pdf-lib |
| Batch: compress, OCR, PDF to images or merge many files to a ZIP | Pro | all of the above |
| Offline licence keys (Ed25519) | – | WebCrypto |

Drafts and recent files live in the Origin Private File System; saved signatures in `chrome.storage.local`. Neither syncs.

## Build and load

```bash
npm install
npm run build          # writes dist/
npm run package        # writes local-pdf.zip for the Web Store
npm test               # end-to-end tests in headless Chrome (needs Chrome at /usr/bin/google-chrome)
```

Load `dist/` with **chrome://extensions → Developer mode → Load unpacked**.

## Licences (Pro)

Keys are `base64url(JSON payload).base64url(Ed25519 signature)`, verified offline against the public key in `src/lib/license.js`.

```bash
node scripts/make-license.mjs "Customer Name" customer@example.com pro [2027-12-31]
```

`keys/dev-private.pem` is a **development** key and is not committed. Before release: generate a production key pair, keep the private key in the payment webhook (e.g. Paddle fulfilment), and replace `PUBLIC_KEY_B64`.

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
test/e2e.mjs               27 end-to-end checks
```

## Known limits (MVP)

- Redaction flattens the whole marked page to an image (200 dpi). Text elsewhere on that page stops being selectable; run OCR afterwards if needed. Form fields are not carried into a redacted copy.
- Compression recompresses RGB and greyscale images. CMYK, indexed and masked images are left as they are.
- OCR ships English only (about 3 MB). More languages are a matter of bundling more `.traineddata.gz` files.
- No password protection or certificate signatures yet (planned Pro features).
- PDF-link takeover needs the optional "access to all sites" permission, which Chrome asks for when the user switches it on.
