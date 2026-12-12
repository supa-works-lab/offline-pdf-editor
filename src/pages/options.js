import { $, toast } from '../lib/ui.js';
import { mountNetLog } from '../lib/netlog.js';
import { verifyLicense, getLicense, mountRenewButton } from '../lib/license.js';
import { clearDrafts } from '../lib/drafts.js';
import { setDefaultViewer } from '../lib/takeover.js';
import { applyIcons } from '../lib/icons.js';
import { markPlan } from '../lib/license.js';
applyIcons();
markPlan();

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

// --- licence
async function refreshLicense() {
  const { licenseKey = '' } = await chrome.storage.local.get('licenseKey');
  $('#licenseKey').value = licenseKey;
  const l = await getLicense();
  const s = $('#licenseStatus');
  if (l.state === 'trial') { s.textContent = `Free trial: every feature is unlocked for ${l.daysLeft} more day${l.daysLeft === 1 ? '' : 's'}. No key needed.`; s.className = 'status ok'; return; }
  if (!licenseKey) { s.textContent = 'Your 90-day trial has ended. You are on the free plan.'; s.className = 'status muted'; return; }
  const until = l.payload?.exp ? new Date(l.payload.exp).toLocaleDateString() : null;
  s.textContent = l.valid ? `Active: ${l.payload.plan.toUpperCase()} licence for ${l.payload.name}${until ? `, valid until ${until} (${l.daysLeft} days)` : ''}.` : l.state === 'expired' ? `Expired on ${until}. Renew to keep Pro.` : `Not valid: ${l.reason}`;
  s.className = 'status ' + (l.state === 'active' ? 'ok' : l.state === 'expiring' ? '' : 'bad');
}
$('#saveKey').onclick = async () => {
  const key = $('#licenseKey').value.trim();
  const r = await verifyLicense(key);
  if (!r.valid) return toast('That key is not valid: ' + r.reason, 'error');
  await chrome.storage.local.set({ licenseKey: key });
  toast('Licence activated. Thank you!', 'ok');
  refreshLicense();
};
$('#removeKey').onclick = async () => { await chrome.storage.local.remove('licenseKey'); refreshLicense(); };
refreshLicense();
mountRenewButton($('#renewBtn'), { always: true });
chrome.storage.onChanged.addListener((c) => { if (c.licenseKey || c.trialStart) refreshLicense(); });

// --- storage
$('#clearDrafts').onclick = async () => { await clearDrafts(); $('#storageStatus').textContent = 'Recent files and drafts deleted.'; };
$('#clearSigs').onclick = async () => { await chrome.storage.local.remove('signatures'); $('#storageStatus').textContent = 'Saved signatures deleted.'; };
