// Supporter-token issuing, shared by the CLI (make-token.mjs) and the donation website's webhook.
// Tokens: base64url(JSON payload).base64url(Ed25519 signature over the payload text).
// A token unlocks nothing (every feature is free); it only hides the yearly donation card.
import crypto from 'node:crypto';
import fs from 'node:fs';

export const SUPPORTER_DAYS = 365;

export function loadPrivateKey(pemPath = process.env.SUPPORTER_PRIVATE_KEY || new URL('../keys/dev-private.pem', import.meta.url)) {
  return crypto.createPrivateKey(fs.readFileSync(pemPath));
}

/**
 * @param {object} [o]
 * @param {string} [o.name]     optional first name to thank the supporter by (shown only in Settings)
 * @param {number} [o.days]     validity, default 365
 * @param {string} [o.exp]      explicit ISO end date (overrides days)
 * @param {string} [o.ref]      payment reference, for support look-ups (never shown)
 * Deliberately no email or amount: the token lives in the browser and needs neither.
 */
export function issueSupporterToken({ name, days = SUPPORTER_DAYS, exp, ref } = {}, privateKey = loadPrivateKey(), now = new Date()) {
  const payload = { v: 1, typ: 'supporter', iat: now.toISOString(), exp: exp || new Date(now.getTime() + days * 86_400_000).toISOString() };
  if (name) payload.name = String(name).slice(0, 40);
  if (ref) payload.ref = String(ref).slice(0, 80);
  const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${p}.${crypto.sign(null, Buffer.from(p), privateKey).toString('base64url')}`;
}

export function generateKeyPair(dir) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(`${dir}/private.pem`, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  return publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64'); // -> PUBLIC_KEY_B64
}
