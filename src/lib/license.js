// Offline licence verification. A licence key is `base64url(payload JSON).base64url(Ed25519 signature)`.
// The payload is checked against the public key embedded below; there is no server call, ever.
export const PUBLIC_KEY_B64 = 'M98jmgk8EP0/dfnLVOH4RVwJp5xpPhJD/xIpR1AFAv0='; // DEV key: replace before release

export const FREE_CAPS = { maxFiles: 5, maxPages: 50, maxImages: 20 };

const b64urlToBytes = (s) => {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
};

export async function verifyLicense(key) {
  try {
    const [p, sig] = String(key).trim().split('.');
    if (!p || !sig) return { valid: false, reason: 'Malformed key' };
    const pub = await crypto.subtle.importKey('raw', b64urlToBytes(PUBLIC_KEY_B64), { name: 'Ed25519' }, false, ['verify']);
    const ok = await crypto.subtle.verify({ name: 'Ed25519' }, pub, b64urlToBytes(sig), new TextEncoder().encode(p));
    if (!ok) return { valid: false, reason: 'Signature does not match' };
    const payload = JSON.parse(new TextDecoder().decode(b64urlToBytes(p)));
    if (payload.exp && Date.parse(payload.exp) < Date.now()) return { valid: false, reason: 'Licence expired', payload };
    return { valid: true, payload };
  } catch (e) {
    return { valid: false, reason: 'Could not verify key: ' + e.message };
  }
}

export async function getLicense() {
  const { licenseKey } = await chrome.storage.local.get('licenseKey');
  if (!licenseKey) return { valid: false, pro: false };
  const r = await verifyLicense(licenseKey);
  return { ...r, pro: r.valid && ['pro', 'teams', 'enterprise'].includes(r.payload?.plan) };
}

export async function isPro() {
  return (await getLicense()).pro;
}
