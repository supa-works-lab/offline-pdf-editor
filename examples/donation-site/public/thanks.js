// After the provider's redirect: fetch the signed supporter token and push it into the extension.
// The extension accepts messages only from this origin (manifest "externally_connectable") and
// verifies the token's signature itself before storing it.
const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);
const ref = params.get('ref') || sessionStorage.getItem('offlinepdf-ref');
const extId = params.get('ext') || sessionStorage.getItem('offlinepdf-ext');
const status = (msg, cls = '') => { $('#status').textContent = msg; $('#status').className = cls; };
function manual(token, why) { $('#manual').hidden = false; $('#token').value = token; status(why, 'bad'); }

(async () => {
  const r = await fetch('/api/token', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ref }) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) return status(data.error || 'Could not confirm the donation.', 'bad');
  if (!/^[a-p]{32}$/.test(extId || '') || !globalThis.chrome?.runtime?.sendMessage) return manual(data.token, 'Open this page from the extension to apply it automatically.');
  chrome.runtime.sendMessage(extId, { type: 'offlinepdf:supporter', token: data.token }, (resp) => {
    if (chrome.runtime.lastError || !resp?.ok) return manual(data.token, 'The extension did not accept the token: ' + (chrome.runtime.lastError?.message || resp?.error || 'no answer'));
    status(`All set. Offline PDF Editor won't ask again until ${new Date(resp.exp).toLocaleDateString()}. You can close this tab.`, 'ok');
    document.body.dataset.done = '1';
  });
})();
