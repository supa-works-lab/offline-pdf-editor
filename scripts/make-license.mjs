// Issue a signed licence key. Usage: node scripts/make-license.mjs "Name" email@example.com [pro|teams] [exp-ISO]
// In production this runs in the payment webhook (e.g. Paddle) with the real private key.
import crypto from 'node:crypto';
import fs from 'node:fs';
const [name = 'Developer', email = 'dev@example.com', plan = 'pro', exp] = process.argv.slice(2);
const key = crypto.createPrivateKey(fs.readFileSync(new URL('../keys/dev-private.pem', import.meta.url)));
const payload = Buffer.from(JSON.stringify({ name, email, plan, iat: new Date().toISOString(), ...(exp ? { exp } : {}) })).toString('base64url');
const sig = crypto.sign(null, Buffer.from(payload), key).toString('base64url');
console.log(`${payload}.${sig}`);
