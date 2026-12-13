import { $, toast } from '../lib/ui.js';
import { mountNetLog } from '../lib/netlog.js';
import { clearDrafts } from '../lib/drafts.js';
import { setDefaultViewer } from '../lib/takeover.js';
import { applyIcons } from '../lib/icons.js';
applyIcons();

mountNetLog($('#netlog'));
$('#version').textContent = chrome.runtime.getManifest().version;
if (location.hash === '#welcome') $('#welcome').hidden = false;

// --- takeover
const ALL = { origins: ['<all_urls>'] };
async function refreshTakeover() {
  const { takeover = false } = await chrome.storage.local.get('takeover');
  const granted = await chrome.permissions.contains(ALL);
  $('#takeover').checked = takeover && granted;
  $('#takeoverStatus').textContent = takeover && granted ? 'On. PDFs you open in a tab will appear in Offline PDF Editor.' : 'Off. Chrome\'s own viewer handles PDF links.';
  $('#takeoverStatus').className = 'status ' + (takeover && granted ? 'ok' : 'muted');
}
$('#takeover').addEventListener('change', async (e) => {
  await setDefaultViewer(e.target.checked);
  refreshTakeover();
});
refreshTakeover();


// --- storage
$('#clearDrafts').onclick = async () => { await clearDrafts(); $('#storageStatus').textContent = 'Recent files and drafts deleted.'; };
$('#clearSigs').onclick = async () => { await chrome.storage.local.remove('signatures'); $('#storageStatus').textContent = 'Saved signatures deleted.'; };
