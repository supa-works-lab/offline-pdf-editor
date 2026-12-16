# Privacy policy

Offline PDF Editor (extension for Chrome and Microsoft Edge) · Last updated: 16 December 2026

## In short

Offline PDF Editor processes your PDF files only on your own device. It does not upload, collect, sell or share your documents or any personal data. It has no servers, no accounts, no analytics and no advertising, and it does not track you.

## Who we are

Offline PDF Editor is published by **Zorro Dev Labs LLC**, 1111B S Governors Ave STE 47896, Dover, DE 19904 ("we"). Contact: [support@zorrolabs.dev](mailto:support@zorrolabs.dev). The source code is public under the GNU AGPL-3.0 at https://github.com/zorro-dev-labs/offline-pdf-editor.

## Your documents

Every feature (viewing, editing, annotating, signing, form filling, merging, splitting, compressing, OCR, redaction, password protection and clean-up) runs inside your browser using libraries that ship inside the extension. Documents are never sent to us or to anyone else. The extension's Content Security Policy only allows it to load its own bundled files, so it cannot send documents to a server even by mistake.

## What is stored on your device

| What | Where | Why |
|---|---|---|
| Recently opened files and unsaved edits (drafts) | Your browser's private extension storage (Origin Private File System), on this device only | To reopen recent files and recover unsaved work. You can delete them in Settings → Stored data. |
| Saved signatures and settings (e.g. "open PDF links in Offline PDF Editor") | `chrome.storage.local`, on this device only | So you don't have to redraw your signature or re-enter settings. |
| Usage counts: install date, last-used date, number of days used, number of files opened, how often each tool was used. No file names or document content. | `chrome.storage.sync` (and a local copy) | So you can see your own usage in Settings → Your usage, and so the counts survive a reinstall. If you use your browser's sync (Chrome Sync with your Google account, or Microsoft Edge sync with your Microsoft account), the browser keeps them in step between your own devices. We never receive them. You can reset them in Settings. |

None of this leaves your control. Uninstalling the extension deletes the local data. Only the usage counts are synced, and only by your browser's own sync between your own devices.

## Opening PDFs from websites (optional)

If you switch on "Open PDF links in Offline PDF Editor", the browser asks you to allow the extension to read the sites you visit. The extension then only acts on tabs that are showing a PDF: it re-reads that PDF from the same address your browser already loaded and displays it in the editor. It does not read other pages, and it does not send anything anywhere. You can switch this off at any time, which also removes the permission.

## Data we collect

None. We do not collect personally identifiable information, health, financial, authentication or location data, personal communications, web history, user activity or website content. We do not use analytics or crash reporting. Because we receive no personal data from the extension, there is nothing for us to sell, share, transfer or use for advertising, creditworthiness or any other purpose.

## Your rights (GDPR and similar laws)

Since we hold no personal data from your use of the extension, there is nothing for us to access, correct or delete on your behalf. You can delete everything the extension stores in Settings → Stored data, or by uninstalling it. For questions, contact [support@zorrolabs.dev](mailto:support@zorrolabs.dev).

## Children

The extension does not collect data from anyone, including children.

## Changes

If this policy changes, we will update this page and the date above. Material changes will be described in the extension's release notes.
