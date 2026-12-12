// Pay-what-you-want, once a year. Every feature is free; this only decides when to show a
// small, dismissible "support the project" card on the start screen (never while editing).
//
//  - First shown after FIRST_DAYS of use and at least MIN_OPENS opened documents.
//  - "Not now" (or picking an amount) hides it for a year.
//  - A donation site can hand back a signed supporter token (externally_connectable, one origin
//    from donation.config.json); a valid token hides the card until it expires (a year).
// The state is four small values (install date, opened-documents count capped at MIN_OPENS, snooze
// date, supporter token), kept in chrome.storage.sync so they survive a reinstall and follow the
// user's Chrome profile to other computers, with a copy in chrome.storage.local for when sync is
// off or unavailable. No document data is ever stored there. The extension never calls the
// donation site; it only opens it in a tab when the user picks an amount.
//
// Token format: base64url(JSON payload) + "." + base64url(Ed25519 signature over the first part).
// Payload: { typ: "supporter", iat, exp, name? }. Verified offline against PUBLIC_KEY_B64.

export const PUBLIC_KEY_B64 = 'M98jmgk8EP0/dfnLVOH4RVwJp5xpPhJD/xIpR1AFAv0='; // DEV key: replace before release (npm run make-token -- --new-keypair)

/* global __DONATE__ */
export const DONATE = __DONATE__; // { origin, url, currency, amounts, suggested }
export const FIRST_DAYS = 21;
export const MIN_OPENS = 5;
export const SNOOZE_DAYS = 365;
const DAY = 86_400_000;

const b64urlToBytes = (s) => {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
};

/** valid = signed by our key, typ supporter, not expired. */
export async function verifySupporterToken(token, now = Date.now()) {
  try {
    const [p, sig] = String(token).trim().split('.');
    if (!p || !sig) return { valid: false, reason: 'Malformed token' };
    const pub = await crypto.subtle.importKey('raw', b64urlToBytes(PUBLIC_KEY_B64), { name: 'Ed25519' }, false, ['verify']);
    const ok = await crypto.subtle.verify({ name: 'Ed25519' }, pub, b64urlToBytes(sig), new TextEncoder().encode(p));
    if (!ok) return { valid: false, reason: 'Signature does not match' };
    const payload = JSON.parse(new TextDecoder().decode(b64urlToBytes(p)));
    if (payload.typ !== 'supporter') return { valid: false, reason: 'Not a supporter token', payload };
    if (!payload.exp || Date.parse(payload.exp) <= now) return { valid: false, expired: true, reason: 'Token expired', payload };
    return { valid: true, payload };
  } catch (e) {
    return { valid: false, reason: 'Could not verify token: ' + e.message };
  }
}

// ---------------------------------------------------------------- state (sync + local)
const KEYS = ['installedAt', 'opens', 'supportSnoozedAt', 'supporterToken'];
const area = (name) => { try { return chrome.storage[name] || null; } catch { return null; } };
const tokenExp = (t) => { try { return Date.parse(JSON.parse(atob(t.split('.')[0].replace(/-/g, '+').replace(/_/g, '/'))).exp) || 0; } catch { return 0; } };

/** Merge both copies: earliest install, most opens, latest snooze, longest-lived token. */
export function mergeState(a = {}, b = {}) {
  const m = {};
  const ia = [a.installedAt, b.installedAt].filter(Number.isFinite);
  if (ia.length) m.installedAt = Math.min(...ia);
  const op = [a.opens, b.opens].filter(Number.isFinite);
  if (op.length) m.opens = Math.max(...op);
  const sn = [a.supportSnoozedAt, b.supportSnoozedAt].filter(Number.isFinite);
  if (sn.length) m.supportSnoozedAt = Math.max(...sn);
  const tk = [a.supporterToken, b.supporterToken].filter((t) => typeof t === 'string' && t);
  if (tk.length) m.supporterToken = tk.sort((x, y) => tokenExp(y) - tokenExp(x))[0];
  return m;
}

export async function readState() {
  const [loc, syn] = await Promise.all([
    area('local')?.get(KEYS).catch(() => ({})) ?? {},
    area('sync')?.get(KEYS).catch(() => ({})) ?? {},
  ]);
  const m = mergeState(loc, syn);
  // heal whichever copy is behind (e.g. after a reinstall, or on a new computer)
  const differs = (x) => KEYS.some((k) => m[k] !== undefined && x[k] !== m[k]);
  if (differs(loc)) await area('local')?.set(m).catch(() => {});
  if (differs(syn)) await area('sync')?.set(m).catch(() => {});
  return m;
}
async function writeState(patch) {
  await Promise.all([area('local')?.set(patch).catch(() => {}), area('sync')?.set(patch).catch(() => {})]);
}
export async function clearSupporterToken() {
  await Promise.all([area('local')?.remove('supporterToken').catch(() => {}), area('sync')?.remove('supporterToken').catch(() => {})]);
}

export async function ensureInstalledAt() {
  const { installedAt } = await readState();
  if (installedAt) return installedAt;
  const now = Date.now();
  await writeState({ installedAt: now });
  return now;
}

/** Count opened documents (the "some use" part of the first-ask rule). Stops at MIN_OPENS to keep sync writes rare. */
export async function noteDocumentOpened() {
  const { opens = 0 } = await readState();
  if (opens >= MIN_OPENS) return;
  await writeState({ opens: opens + 1 });
}

/** Store a token pushed by the donation site or pasted in Settings. Never shortens a current one. */
export async function acceptSupporterToken(token) {
  const v = await verifySupporterToken(token);
  if (!v.valid) return { ok: false, error: v.reason };
  const { supporterToken } = await readState();
  if (supporterToken) {
    const cur = await verifySupporterToken(supporterToken);
    if (cur.valid && Date.parse(cur.payload.exp) >= Date.parse(v.payload.exp)) return { ok: true, unchanged: true, exp: cur.payload.exp };
  }
  await writeState({ supporterToken: token.trim() });
  return { ok: true, exp: v.payload.exp };
}

export async function getSupportStatus(now = Date.now()) {
  const s = await readState();
  const installedAt = s.installedAt || (await ensureInstalledAt());
  const token = s.supporterToken ? await verifySupporterToken(s.supporterToken, now) : null;
  const supporterUntil = token?.valid ? token.payload.exp : null;
  const snoozedUntil = s.supportSnoozedAt ? s.supportSnoozedAt + SNOOZE_DAYS * DAY : 0;
  const due = !supporterUntil && now - installedAt >= FIRST_DAYS * DAY && (s.opens || 0) >= MIN_OPENS && now >= snoozedUntil;
  return { due, supporterUntil, supporterName: token?.valid ? token.payload.name || null : null, snoozedUntil: snoozedUntil || null, installedAt, opens: s.opens || 0 };
}

export const snoozeSupport = () => writeState({ supportSnoozedAt: Date.now() });

export function donateUrl(amount) {
  const u = new URL(DONATE.url);
  if (amount != null) u.searchParams.set('amount', String(amount));
  u.searchParams.set('currency', DONATE.currency);
  u.searchParams.set('ext', chrome.runtime.id); // so the page can hand the supporter token back
  return u.href;
}

const money = (n) => { try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: DONATE.currency, maximumFractionDigits: 0 }).format(n); } catch { return `${n} ${DONATE.currency}`; } };

/** Render the card into `host` (start screen only) when it is due. Returns true if shown. */
export async function mountSupportCard(host, { force = false } = {}) {
  if (!host) return false;
  if (!DONATE.url) { host.hidden = true; return false; } // donations not configured in this build
  const st = await getSupportStatus();
  if (!st.due && !force) { host.hidden = true; host.innerHTML = ''; return false; }
  host.hidden = false;
  host.innerHTML = `
    <div class="support-card" role="region" aria-label="Support Offline PDF Editor">
      <div class="sc-icon" data-icon="hand-heart"></div>
      <div class="sc-text">
        <b>Enjoying Offline PDF Editor?</b>
        <p>It is free and open source, with no ads and no tracking. If it saved you time this year, chip in whatever feels right. Once a year we ask; that's it.</p>
        <div class="sc-amounts">${DONATE.amounts.map((a) => `<button class="sc-amt${a === DONATE.suggested ? ' suggested' : ''}" data-amount="${a}">${money(a)}</button>`).join('')}<button class="sc-amt" data-amount="">Other</button></div>
      </div>
      <button class="sc-close ghost" data-act="later">Not now</button>
    </div>`;
  const { applyIcons } = await import('./icons.js');
  applyIcons(host);
  host.querySelectorAll('[data-amount]').forEach((b) => b.addEventListener('click', async () => {
    await snoozeSupport();
    chrome.tabs.create({ url: donateUrl(b.dataset.amount === '' ? null : +b.dataset.amount) });
    host.querySelector('.sc-text').innerHTML = '<b>Thank you!</b><p>The donation page opened in a new tab. Nothing about your documents is shared.</p>';
    host.querySelector('.sc-close').textContent = 'Close';
  }));
  host.querySelector('[data-act=later]').addEventListener('click', async () => { await snoozeSupport(); host.hidden = true; host.innerHTML = ''; });
  return true;
}

/** Wire every [data-donate] button (header Donate buttons) to open the donation page in a new tab. */
export function mountDonateButtons(root = document) {
  for (const b of root.querySelectorAll('[data-donate]')) {
    if (!DONATE.url) { b.hidden = true; continue; } // donations not configured in this build
    b.addEventListener('click', () => chrome.tabs.create({ url: donateUrl(null) }));
  }
}
