// Licence issuing, shared by the CLI (make-license.mjs) and the licence website / Paddle webhook.
// Keys: base64url(JSON payload).base64url(Ed25519 signature over the payload text).
import crypto from 'node:crypto';
import fs from 'node:fs';

export const DEFAULT_SUBSCRIPTION_DAYS = 35; // a monthly period plus a few days of slack for renewal

export function loadPrivateKey(pemPath = process.env.LICENCE_PRIVATE_KEY || new URL('../keys/dev-private.pem', import.meta.url)) {
  return crypto.createPrivateKey(fs.readFileSync(pemPath));
}

/**
 * @param {object} o
 * @param {string} o.name, o.email
 * @param {'pro'|'teams'|'enterprise'} [o.plan]
 * @param {number|null} [o.days]  validity in days; null = perpetual (one-time licence)
 * @param {string} [o.exp]        explicit ISO end date (overrides days)
 * @param {string} [o.subscriptionId]  e.g. Paddle subscription id, for support look-ups
 * @param {number} [o.seats]
 */
export function issueLicense({ name, email, plan = 'pro', days = DEFAULT_SUBSCRIPTION_DAYS, exp, subscriptionId, seats }, privateKey = loadPrivateKey(), now = new Date()) {
  const payload = { v: 1, name, email, plan, iat: now.toISOString() };
  const end = exp || (days != null ? new Date(now.getTime() + days * 86_400_000).toISOString() : null);
  if (end) payload.exp = end;
  if (subscriptionId) payload.sub = subscriptionId;
  if (seats) payload.seats = seats;
  const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${p}.${crypto.sign(null, Buffer.from(p), privateKey).toString('base64url')}`;
}

export function generateKeyPair(dir) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(`${dir}/private.pem`, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  return publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64'); // -> PUBLIC_KEY_B64
}
