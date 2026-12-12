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

## Check 2: `externally_connectable` (supporter token)

The manifest lists exactly one origin under `externally_connectable` (the donation website, set in `donation.config.json`). Only pages on that origin can send a message to the extension, and the only message that changes anything is "here is a supporter token". The handler in `src/background.js`:

- rejects any sender whose origin is not the donation origin;
- verifies the token's Ed25519 signature offline with the embedded public key, and rejects expired or wrongly typed tokens;
- returns only `{ ok, exp }`. It exposes no documents, files, settings or usage.

A token unlocks nothing (every feature is free); it only hides the yearly donation card. The direction is one way: the website pushes a token in; the extension never calls the website. The CSP and the absence of host permissions are unchanged, so the extension still cannot make the request even if it tried. The donation page opens in an ordinary tab, only when the user picks an amount.

## Check 3: `src/content/takeover.js`

The only code that runs outside the extension's own pages. It runs only in tabs showing a PDF (`document.contentType === 'application/pdf'`) and only if the user opted in. It performs one request, a `GET` of the URL the tab already loaded (usually answered from cache), and passes the bytes to the viewer frame with `postMessage`. It sends nothing.

## Other evidence

- All engines (MuPDF's WebAssembly build, pdf.js, pdf-lib, Tesseract.js with its English model, fflate) are bundled in the package; `THIRD_PARTY_LICENSES.txt` lists them. Nothing is downloaded at runtime. MuPDF is loaded from the extension's own files by the PDF worker, which is covered by the same CSP.
- There are no licence keys, accounts or activation. No phone-home, no telemetry.
- **What `chrome.storage.sync` holds.** Only the donation reminder's state, so it survives a reinstall and a donor is not asked again on their other computers: `installedAt` (a timestamp), `opens` (a count that stops at 5), `supportSnoozedAt` (a timestamp) and `supporterToken` (the signed token, if any). That is under 1 KB. Chrome syncs it only if the user has Chrome Sync on, through their own Google account, exactly like any extension setting; the extension itself still makes no requests. No document, file name, page content, signature or draft is ever written there; those stay in `chrome.storage.local` and the Origin Private File System on the device. A copy of the four values is also kept in `chrome.storage.local` for when sync is off; when the two differ, the earliest install date, highest count, latest snooze and longest-valid token win.
- The full source code is public under the AGPL-3.0, so all of the above can be checked line by line.
- Every page shows a live network indicator ("Network: 0 external") with a log of any request that left the device or was blocked.
- The end-to-end suite (`npm test`) records every request made by every page during a full run of all features (including MuPDF redaction, passwords and clean-up) and fails if any goes to an outside host.

## Redaction and passwords

- Redaction uses MuPDF's redaction engine: glyphs, image pixels and vector paths under the marked areas are removed from the content streams, unreachable objects are garbage-collected, and document metadata is dropped. Tests check that the redacted strings are absent from the decompressed file bytes.
- Passwords never leave the page. Protected files are decrypted in memory to edit them and re-encrypted with AES-256 when saved.
