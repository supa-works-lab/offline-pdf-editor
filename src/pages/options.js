import { BROWSER, applyBrowserName } from '../lib/browser.js';
import { $, toast } from '../lib/ui.js';
import { mountNetLog } from '../lib/netlog.js';
import { clearDrafts } from '../lib/drafts.js';
import { setDefaultViewer } from '../lib/takeover.js';
import { applyIcons } from '../lib/icons.js';
import { readUsage, resetUsage } from '../lib/usage.js';
applyIcons();
applyBrowserName();

mountNetLog($('#netlog'));
$('#version').textContent = chrome.runtime.getManifest().version;
if (location.hash === '#welcome') $('#welcome').hidden = false;

// --- takeover
const ALL = { origins: ['<all_urls>'] };
async function refreshTakeover() {
  const { takeover = false } = await chrome.storage.local.get('takeover');
  const granted = await chrome.permissions.contains(ALL);
  $('#takeover').checked = takeover && granted;
  $('#takeoverStatus').textContent = takeover && granted ? 'On. PDFs you open in a tab will appear in Offline PDF Editor.' : `Off. ${BROWSER}'s own viewer handles PDF links.`;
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

// --- usage statistics (local to the user's profile)
const TOOL_NAMES = { rotL: 'Rotate page', rotR: 'Rotate page', rotAll: 'Rotate all', delPage: 'Delete page', organize: 'Organise', insert: 'Insert PDF', extract: 'Extract pages', split: 'Split', edittext: 'Edit text', images: 'Move/delete images', redact: 'Redact', protect: 'Password', clean: 'Clean up', metadata: 'Properties', compress: 'Compress', ocr: 'OCR', extractImages: 'Extract images', toImages: 'Pages as images' };
async function renderUsage() {
  const u = await readUsage();
  const days = u.installedAt ? Math.floor((Date.now() - u.installedAt) / 864e5) : 0;
  const tools = Object.entries(u.tools).reduce((m, [k, n]) => { const name = TOOL_NAMES[k] || k.replace(/^multi/, 'Tools page: ').replace(/([a-z])([A-Z])/g, '$1 $2'); m[name] = (m[name] || 0) + n; return m; }, {});
  const top = Object.entries(tools).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, n]) => `${k} (${n})`).join(', ') || 'none yet';
  const rows = [
    ['Installed', u.installedAt ? `${new Date(u.installedAt).toLocaleDateString()} (${days ? `${days} day${days === 1 ? '' : 's'} ago` : 'today'})` : 'unknown'],
    ['Days used', String(u.activeDays)],
    ['Files opened', String(u.opens)],
    ['Last used', u.lastUsedAt ? new Date(u.lastUsedAt).toLocaleString() : 'never'],
    ['Most used tools', top],
  ];
  const dl = $('#usageStats'); dl.textContent = '';
  for (const [k, v] of rows) { const dt = document.createElement('dt'); dt.textContent = k; const dd = document.createElement('dd'); dd.textContent = v; dl.append(dt, dd); }
}
$('#resetUsage').onclick = async () => { await resetUsage(); renderUsage(); toast('Statistics reset.'); };
renderUsage();
