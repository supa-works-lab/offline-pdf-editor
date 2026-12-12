// Issue a signed supporter token from the command line (e.g. for someone who donated by bank transfer).
//   node scripts/make-token.mjs [--name Jane] [--days 365 | --exp 2027-12-31] [--ref pay_123]
//   node scripts/make-token.mjs --new-keypair keys/prod     (prints the public key for src/lib/supporter.js)
import { issueSupporterToken, generateKeyPair, SUPPORTER_DAYS } from './issue-token.mjs';

const args = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : undefined; };
if (args.includes('--new-keypair')) {
  console.log('PUBLIC_KEY_B64 =', generateKeyPair(opt('new-keypair') || 'keys/prod'));
  process.exit(0);
}
console.log(issueSupporterToken({
  name: opt('name'),
  exp: opt('exp'),
  days: opt('days') != null ? Number(opt('days')) : SUPPORTER_DAYS,
  ref: opt('ref'),
}));
