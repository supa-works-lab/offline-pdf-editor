// PDF-link takeover (opt-in). Runs only in tabs where the browser is displaying a PDF.
// It re-reads the PDF the tab already loaded (same URL, same origin, usually from cache)
// and hands the bytes to the extension's viewer in a full-page frame. Nothing is sent anywhere else.
(async () => {
  if (document.contentType !== 'application/pdf' || window.__offlinePdf) return;
  window.__offlinePdf = true;
  let buffer, name;
  try {
    const res = await fetch(location.href, { credentials: 'include' });
    if (!res.ok) return;
    buffer = await res.arrayBuffer();
    const cd = res.headers.get('content-disposition') || '';
    const m = cd.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i);
    name = m ? decodeURIComponent(m[1]) : decodeURIComponent(location.pathname.split('/').pop() || 'document.pdf');
    if (!/\.pdf$/i.test(name)) name += '.pdf';
  } catch {
    return; // leave the built-in viewer in place
  }
  const frame = document.createElement('iframe');
  frame.src = chrome.runtime.getURL('viewer.html');
  frame.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;border:0;z-index:2147483647;background:#fff';
  frame.allow = 'clipboard-write';
  addEventListener('message', (e) => {
    // The viewer is served from a per-session (dynamic) extension URL, so match on the frame itself
    // and require an extension origin rather than a fixed ID.
    if (e.source !== frame.contentWindow || !e.origin.startsWith('chrome-extension://') || e.data?.type !== 'offlinepdf:ready' || !buffer) return;
    frame.contentWindow.postMessage({ type: 'offlinepdf:file', buffer, name, url: location.href }, e.origin, [buffer]);
    buffer = null;
  });
  document.body.replaceChildren(frame);
  document.title = name;
})();
