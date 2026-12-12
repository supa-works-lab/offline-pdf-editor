// Issue a signed licence key from the command line.
//   node scripts/make-license.mjs --name "Jane" --email jane@example.com [--plan pro] [--days 35 | --exp 2027-01-31 | --perpetual] [--sub sub_123]
//   node scripts/make-license.mjs --new-keypair keys/prod     (prints the public key for src/lib/license.js)
// In production the same issueLicense() runs in the licence website's renewal webhook.
import { issueLicense, generateKeyPair, DEFAULT_SUBSCRIPTION_DAYS } from './issue-license.mjs';

const args = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : undefined; };
if (args.includes('--new-keypair')) {
  console.log('PUBLIC_KEY_B64 =', generateKeyPair(opt('new-keypair') || 'keys/prod'));
  process.exit(0);
}
// positional form kept for compatibility: name email plan [exp]
const pos = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')));
console.log(issueLicense({
  name: opt('name') ?? pos[0] ?? 'Developer',
  email: opt('email') ?? pos[1] ?? 'dev@example.com',
  plan: opt('plan') ?? pos[2] ?? 'pro',
  exp: opt('exp') ?? pos[3],
  days: args.includes('--perpetual') ? null : opt('days') != null ? Number(opt('days')) : DEFAULT_SUBSCRIPTION_DAYS,
  subscriptionId: opt('sub'),
}));
