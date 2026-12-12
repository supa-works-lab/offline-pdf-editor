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

## Check 2: `externally_connectable` (licence renewal)

The manifest lists exactly one origin under `externally_connectable` (the licence website, set in `licence.config.json`). Only pages on that origin can send a message to the extension, and the only message that changes anything is "here is a licence key". The handler in `src/background.js`:

- rejects any sender whose origin is not the licence origin;
- verifies the key's Ed25519 signature offline with the embedded public key, rejects expired keys, and rejects a key that would shorten the current licence;
- returns only `{ ok, plan, exp }`. It exposes no documents, files, settings or usage.

The direction is one way: the website pushes a key in; the extension never calls the website. The CSP and the absence of host permissions are unchanged, so the extension still cannot make the request even if it tried. Renewal happens in an ordinary tab that the user opens with the Renew button.

## Check 3: `src/content/takeover.js`

The only code that runs outside the extension's own pages. It runs only in tabs showing a PDF (`document.contentType === 'application/pdf'`) and only if the user opted in. It performs one request, a `GET` of the URL the tab already loaded (usually answered from cache), and passes the bytes to the viewer frame with `postMessage`. It sends nothing.

## Other evidence

- All engines (pdf.js, pdf-lib, Tesseract.js with its English model, fflate) are bundled in the package; `THIRD_PARTY_LICENSES.txt` lists them. Nothing is downloaded at runtime.
- Licence keys are verified offline with an embedded Ed25519 public key. There is no activation server, no phone-home and no telemetry. Subscription keys simply carry an end date.
- Every page shows a live network indicator ("Network: 0 external") with a log of any request that left the device or was blocked.
- The end-to-end suite (`npm test`) records every request made by every page during a full run of all features and fails if any goes to an outside host.
