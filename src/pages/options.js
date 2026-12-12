import { $, toast } from '../lib/ui.js';
import { mountNetLog } from '../lib/netlog.js';
import { getSupportStatus, acceptSupporterToken, donateUrl, verifySupporterToken, readState, clearSupporterToken, mountDonateButtons, DONATE } from '../lib/supporter.js';
import { clearDrafts } from '../lib/drafts.js';
import { setDefaultViewer } from '../lib/takeover.js';
import { applyIcons } from '../lib/icons.js';
applyIcons();
mountDonateButtons();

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

// --- support
async function refreshSupport() {
  const st = await getSupportStatus();
  const { supporterToken = '' } = await readState();
  $('#supporterToken').value = supporterToken;
  const s = $('#supportStatus');
  if (st.supporterUntil) { s.textContent = `Thank you${st.supporterName ? ', ' + st.supporterName : ''}! You are a supporter until ${new Date(st.supporterUntil).toLocaleDateString()}. The yearly card stays hidden until then.`; s.className = 'status ok'; return; }
  if (supporterToken) { const v = await verifySupporterToken(supporterToken); s.textContent = 'Saved token is not valid: ' + v.reason; s.className = 'status bad'; return; }
  s.textContent = st.snoozedUntil && st.snoozedUntil > Date.now() ? `The donation card is hidden until ${new Date(st.snoozedUntil).toLocaleDateString()}.` : 'Everything is free. The donation card appears on the start screen at most once a year.';
  s.className = 'status muted';
}
if (!DONATE.url) { $('#donateNow').hidden = true; $('#showCard').hidden = true; } // donations not configured in this build
$('#donateNow').onclick = () => chrome.tabs.create({ url: donateUrl(null) });
$('#showCard').onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL('viewer.html?supportPreview=1') });
$('#saveToken').onclick = async () => {
  const r = await acceptSupporterToken($('#supporterToken').value);
  if (!r.ok) return toast('That token is not valid: ' + r.error, 'error');
  toast('Thank you for supporting Offline PDF Editor!', 'ok');
  refreshSupport();
};
$('#removeToken').onclick = async () => { await clearSupporterToken(); refreshSupport(); };
refreshSupport();
chrome.storage.onChanged.addListener((c, a) => { if (a === 'local' && (c.supporterToken || c.supportSnoozedAt)) refreshSupport(); });

// --- storage
$('#clearDrafts').onclick = async () => { await clearDrafts(); $('#storageStatus').textContent = 'Recent files and drafts deleted.'; };
$('#clearSigs').onclick = async () => { await chrome.storage.local.remove('signatures'); $('#storageStatus').textContent = 'Saved signatures deleted.'; };
