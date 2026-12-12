// Offline licence verification. A licence key is `base64url(payload JSON).base64url(Ed25519 signature)`.
// The payload is checked against the public key embedded below; there is no server call, ever.
// Subscription keys carry an `exp` date; Pro stays active until then. Renewal happens on the
// licence website, which hands the new key to the extension (see background.js); the extension
// itself never contacts the website.
export const PUBLIC_KEY_B64 = 'M98jmgk8EP0/dfnLVOH4RVwJp5xpPhJD/xIpR1AFAv0='; // DEV key: replace before release

/* global __LICENCE_ORIGIN__, __LICENCE_RENEW_URL__ */
export const LICENCE_ORIGIN = __LICENCE_ORIGIN__;
export const RENEW_URL = __LICENCE_RENEW_URL__;
export const RENEW_WARNING_DAYS = 7;
const PRO_PLANS = ['pro', 'teams', 'enterprise'];

export const FREE_CAPS = { maxFiles: 5, maxPages: 50, maxImages: 20 };

const b64urlToBytes = (s) => {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
};

/** Checks the signature only; returns { signed, payload } */
async function checkSignature(key) {
  const [p, sig] = String(key).trim().split('.');
  if (!p || !sig) return { signed: false, reason: 'Malformed key' };
  const pub = await crypto.subtle.importKey('raw', b64urlToBytes(PUBLIC_KEY_B64), { name: 'Ed25519' }, false, ['verify']);
  const ok = await crypto.subtle.verify({ name: 'Ed25519' }, pub, b64urlToBytes(sig), new TextEncoder().encode(p));
  if (!ok) return { signed: false, reason: 'Signature does not match' };
  return { signed: true, payload: JSON.parse(new TextDecoder().decode(b64urlToBytes(p))) };
}

/** valid = correctly signed and not expired */
export async function verifyLicense(key, now = Date.now()) {
  try {
    const s = await checkSignature(key);
    if (!s.signed) return { valid: false, reason: s.reason };
    const { payload } = s;
    if (payload.exp && Date.parse(payload.exp) <= now) return { valid: false, expired: true, reason: 'Licence expired', payload };
    return { valid: true, payload };
  } catch (e) {
    return { valid: false, reason: 'Could not verify key: ' + e.message };
  }
}

/**
 * Current licence with a UI-friendly state:
 * none | active | expiring (within RENEW_WARNING_DAYS) | expired | invalid
 */
export async function getLicense() {
  const { licenseKey } = await chrome.storage.local.get('licenseKey');
  if (!licenseKey) return { valid: false, pro: false, state: 'none' };
  const r = await verifyLicense(licenseKey);
  const exp = r.payload?.exp ? Date.parse(r.payload.exp) : null;
  const daysLeft = exp ? Math.ceil((exp - Date.now()) / 86_400_000) : null;
  const state = r.valid ? (daysLeft != null && daysLeft <= RENEW_WARNING_DAYS ? 'expiring' : 'active') : r.expired ? 'expired' : 'invalid';
  return { ...r, pro: r.valid && PRO_PLANS.includes(r.payload?.plan), state, daysLeft, renewable: !!r.payload?.exp };
}

export async function isPro() {
  return (await getLicense()).pro;
}

/**
 * Decide whether a key handed over by the licence website should replace the stored one.
 * It must be validly signed and unexpired, and must not shorten an existing licence.
 */
export async function acceptIncomingKey(key) {
  const r = await verifyLicense(key);
  if (!r.valid) return { ok: false, error: r.reason };
  if (!PRO_PLANS.includes(r.payload.plan)) return { ok: false, error: 'Unknown plan' };
  const cur = await getLicense();
  if (cur.valid) {
    const curExp = cur.payload.exp ? Date.parse(cur.payload.exp) : Infinity;
    const newExp = r.payload.exp ? Date.parse(r.payload.exp) : Infinity;
    if (newExp < curExp) return { ok: false, error: 'The stored licence runs longer than this one' };
  }
  await chrome.storage.local.set({ licenseKey: String(key).trim() });
  return { ok: true, plan: r.payload.plan, exp: r.payload.exp || null };
}

/** Open the licence website in a new tab. The extension ID lets that page send the key back. */
export function openRenewPage(reason = 'renew') {
  const u = new URL(RENEW_URL);
  u.searchParams.set('ext', chrome.runtime.id);
  u.searchParams.set('reason', reason);
  return chrome.tabs.create({ url: u.href, active: true });
}

/** Wire a button that appears when the licence is about to expire or has expired. */
export async function mountRenewButton(btn, { always = false } = {}) {
  const render = async () => {
    const l = await getLicense();
    const show = always || l.state === 'expiring' || (l.state === 'expired' && l.renewable);
    btn.hidden = !show;
    btn.classList.toggle('warn', l.state === 'expired');
    btn.textContent = l.state === 'expired' ? 'Pro expired: Renew' : l.state === 'expiring' ? `Renew Pro (${l.daysLeft} day${l.daysLeft === 1 ? '' : 's'} left)` : l.pro ? 'Manage licence' : 'Get Pro';
    btn.title = 'Opens the Local PDF licence page in a new tab. Your new key is sent back to the extension and checked on this device.';
  };
  btn.addEventListener('click', () => openRenewPage(btn.classList.contains('warn') ? 'expired' : 'renew'));
  chrome.storage.onChanged.addListener((c) => { if (c.licenseKey) render(); });
  await render();
}
