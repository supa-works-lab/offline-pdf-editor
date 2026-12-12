import { acceptSupporterToken, ensureInstalledAt, DONATE } from './lib/supporter.js';

// Service worker: opens the viewer, and (only if the user opts in) registers the PDF takeover script.
const TAKEOVER_ID = 'offlinepdf-takeover';

chrome.action.onClicked.addListener(() => chrome.tabs.create({ url: chrome.runtime.getURL('viewer.html') }));

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  await ensureInstalledAt(); // local only: used to wait a few weeks before the first donation reminder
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

// Supporter-token handoff from the donation website (manifest: externally_connectable, limited to that one
// origin). The website pushes a token to us; we never call out. It is accepted only if its Ed25519
// signature verifies offline and it is unexpired. All it does is hide the yearly donation card.
chrome.runtime.onMessageExternal.addListener((msg, sender, reply) => {
  if (!DONATE.origin || sender.origin !== DONATE.origin) { reply({ ok: false, error: 'Origin not allowed' }); return; }
  if (msg?.type === 'offlinepdf:hello') { reply({ ok: true, version: chrome.runtime.getManifest().version }); return; }
  if (msg?.type === 'offlinepdf:supporter' && typeof msg.token === 'string' && msg.token.length < 4096) {
    acceptSupporterToken(msg.token).then(reply, (e) => reply({ ok: false, error: e.message }));
    return true;
  }
  reply({ ok: false, error: 'Unknown message' });
});
