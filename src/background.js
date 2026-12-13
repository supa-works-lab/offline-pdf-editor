import { ensureInstalledAt } from './lib/usage.js';

// Service worker: opens the viewer, and (only if the user opts in) registers the PDF takeover script.
const TAKEOVER_ID = 'offlinepdf-takeover';

chrome.action.onClicked.addListener(() => chrome.tabs.create({ url: chrome.runtime.getURL('viewer.html') }));

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  await ensureInstalledAt(); // usage statistics on the user's own profile (see lib/usage.js)
  // Earlier development builds kept donation-reminder state; the extension is now simply free.
  chrome.storage.sync.remove(['supportSnoozedAt', 'supporterToken']).catch(() => {});
  chrome.storage.local.remove(['supportSnoozedAt', 'supporterToken']).catch(() => {});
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
