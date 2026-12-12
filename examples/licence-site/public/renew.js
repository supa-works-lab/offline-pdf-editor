// Renewal page: gets a fresh key from this site, then pushes it into the extension.
// The extension allows messages only from this origin (manifest "externally_connectable")
// and verifies the key's signature itself before storing it.
const params = new URLSearchParams(location.search);
const extId = params.get('ext');
const $ = (s) => document.querySelector(s);
const status = (msg, cls = '') => { $('#status').textContent = msg; $('#status').className = cls; };

function showManual(key, why) {
  $('#manual').hidden = false;
  $('#key').value = key;
  status(why || 'Your key is ready.', why ? 'bad' : 'ok');
}

function sendToExtension(key) {
  if (!/^[a-p]{32}$/.test(extId || '') || !globalThis.chrome?.runtime?.sendMessage) return showManual(key, 'Open this page from the extension\'s Renew button to install the key automatically.');
  chrome.runtime.sendMessage(extId, { type: 'offlinepdf:licence', key }, (resp) => {
    if (chrome.runtime.lastError || !resp?.ok) return showManual(key, 'The extension did not accept the key: ' + (chrome.runtime.lastError?.message || resp?.error || 'no answer'));
    const until = resp.exp ? ' until ' + new Date(resp.exp).toLocaleDateString() : '';
    status(`Done. Offline PDF Editor Pro is active${until}. You can close this tab.`, 'ok');
    document.body.dataset.done = '1';
  });
}

$('#signin').addEventListener('submit', async (e) => {
  e.preventDefault();
  status('Renewing…');
  const r = await fetch('/api/licence', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: $('#email').value }) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) return status(data.error || 'Renewal failed', 'bad');
  sendToExtension(data.key);
});
