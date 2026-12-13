# Security one-pager: how to verify that Offline PDF Editor sends nothing out

**Claim:** documents opened in Offline PDF Editor are processed only on the device. The extension has no server, and its editor pages cannot reach one.

## Check 1: `manifest.json`

- `permissions`: `storage`, `unlimitedStorage`, `scripting`. None of these grants network access.
- No `host_permissions`. The only site access is **optional** (`optional_host_permissions`) and is requested only when the user switches on "Open PDF links in Offline PDF Editor". Turning it off removes it again.
- `content_security_policy.extension_pages` applies to every extension page and worker:
  ```
  default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' blob: data:;
  img-src 'self' blob: data:; worker-src 'self'; form-action 'none'; object-src 'none'; base-uri 'none'
  ```
  `connect-src` permits only the extension's own files, `blob:` and `data:`, so `fetch`, XHR, WebSocket and beacons to any other host are blocked by Chrome itself, even if code tried. `script-src 'self'` means no remote or inline code; WebAssembly is allowed only from bundled files.

## Check 2: `src/content/takeover.js`

The only code that runs outside the extension's own pages. It runs only in tabs showing a PDF (`document.contentType === 'application/pdf'`) and only if the user opted in. It performs one request, a `GET` of the URL the tab already loaded (usually answered from cache), and passes the bytes to the viewer frame with `postMessage`. It sends nothing.

## Other evidence

- All engines (MuPDF's WebAssembly build, pdf.js, pdf-lib, Tesseract.js with its English model, fflate) are bundled in the package; `THIRD_PARTY_LICENSES.txt` lists them. Nothing is downloaded at runtime. MuPDF is loaded from the extension's own files by the PDF worker, which is covered by the same CSP.
- There are no licence keys, accounts or activation. No phone-home, no telemetry.
- **What `chrome.storage.sync` holds.** Only usage counts (`usage`): install date, last-used date, number of days used, number of files opened and a count per tool. No file names, page content, signatures or drafts. Chrome syncs it only if the user has Chrome Sync on, through their own Google account, like any extension setting; the extension itself sends it nowhere. Users can see and reset it in Settings → Your usage. Settings, signatures and drafts stay in `chrome.storage.local` and the Origin Private File System on the device.
- **No `externally_connectable`.** No website can send messages to the extension.
- The full source code is public under the AGPL-3.0, so all of the above can be checked line by line.
- Every page shows a live network indicator ("Network: 0 external") with a log of any request that left the device or was blocked.
- The end-to-end suite (`npm test`) records every request made by every page during a full run of all features (including MuPDF redaction, passwords and clean-up) and fails if any goes to an outside host.

## Redaction and passwords

- Redaction uses MuPDF's redaction engine: glyphs, image pixels and vector paths under the marked areas are removed from the content streams, unreachable objects are garbage-collected, and document metadata is dropped. Tests check that the redacted strings are absent from the decompressed file bytes.
- Passwords never leave the page. Protected files are decrypted in memory to edit them and re-encrypted with AES-256 when saved.
