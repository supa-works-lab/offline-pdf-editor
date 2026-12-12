import { acceptIncomingKey, ensureTrialStarted, LICENCE_ORIGIN } from './lib/license.js';

// Service worker: opens the viewer, and (only if the user opts in) registers the PDF takeover script.
const TAKEOVER_ID = 'offlinepdf-takeover';

chrome.action.onClicked.addListener(() => chrome.tabs.create({ url: chrome.runtime.getURL('viewer.html') }));

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  await ensureTrialStarted(); // 90-day full trial starts on first install
  if (reason === 'install') chrome.tabs.create({ url: chrome.runtime.getURL('viewer.html?welcome=1') });
  await syncTakeover();
});
chrome.runtime.onStartup.addListener(syncTakeover);
chrome.permissions.onAdded.addListener(syncTakeover);
chrome.permissions.onRemoved.addListener(syncTakeover);
chrome.storage.onChanged.addListener((c) => { if (c.takeover) syncTakeover(); });

// Serialised so overlapping triggers (storage change + message) cannot double-register.
let chain = Promise.resolve();
function syncTakeover() {
  chain = chain.then(doSync).catch((e) => console.warn('takeover sync', e));
  return chain;
}
async function doSync() {
  const { takeover = false } = await chrome.storage.local.get('takeover');
  const granted = await chrome.permissions.contains({ origins: ['<all_urls>'] });
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [TAKEOVER_ID] });
  if (takeover && granted) {
    if (!existing.length) {
      await chrome.scripting.registerContentScripts([{ id: TAKEOVER_ID, js: ['content/takeover.js'], matches: ['<all_urls>'], runAt: 'document_end', allFrames: false, persistAcrossSessions: true }]);
    }
  } else if (existing.length) {
    await chrome.scripting.unregisterContentScripts({ ids: [TAKEOVER_ID] });
  }
}

chrome.runtime.onMessage.addListener((msg, _s, reply) => {
  if (msg?.type === 'syncTakeover') { syncTakeover().then(() => reply(true)); return true; }
});

// Licence handoff from the licence website (manifest: externally_connectable, limited to that one origin).
// The website pushes a key to us; we never call out. The key is accepted only if its Ed25519
// signature verifies offline, it is unexpired, and it does not shorten the current licence.
chrome.runtime.onMessageExternal.addListener((msg, sender, reply) => {
  if (sender.origin !== LICENCE_ORIGIN) { reply({ ok: false, error: 'Origin not allowed' }); return; }
  if (msg?.type === 'offlinepdf:hello') { reply({ ok: true, version: chrome.runtime.getManifest().version }); return; }
  if (msg?.type === 'offlinepdf:licence' && typeof msg.key === 'string' && msg.key.length < 4096) {
    acceptIncomingKey(msg.key).then(reply, (e) => reply({ ok: false, error: e.message }));
    return true;
  }
  reply({ ok: false, error: 'Unknown message' });
});
