// Builds the Chrome Web Store upload zip and refuses to package anything that should not ship.
//   npm run package:store                      (uses donation.config.json)
//   DONATE_ORIGIN= DONATE_URL= npm run package:store   (donations switched off)
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = path.join(root, 'build-store');
execSync('node build.mjs', { cwd: root, env: { ...process.env, OUTDIR: out }, stdio: 'inherit' });

const problems = [];
const man = JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8'));
if (man.description.length > 132) problems.push(`manifest description is ${man.description.length} characters (max 132)`);
if (man.host_permissions) problems.push('manifest has host_permissions (only optional_host_permissions are allowed)');
const files = [];
(function walk(d) { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); fs.statSync(p).isDirectory() ? walk(p) : files.push(path.relative(out, p)); } })(out);
for (const f of files) {
  if (/(^|\/)(keys|test|examples|node_modules)\//.test(f) || /\.(pem|map)$/.test(f) || /^\./.test(path.basename(f))) problems.push('should not ship: ' + f);
}
const text = files.filter((f) => /\.(js|html|json|css)$/.test(f)).map((f) => fs.readFileSync(path.join(out, f), 'utf8')).join('\n');
if (/example\.com/.test(JSON.stringify(man)) || /https?:\/\/[a-z-]+\.example\.com/.test(text)) problems.push('placeholder example.com domain still configured (set donation.config.json or DONATE_ORIGIN/DONATE_URL)');
if (/localhost:87/.test(text)) problems.push('test-only localhost URL in the bundle');
const devKey = 'M98jmgk8EP0/dfnLVOH4RVwJp5xpPhJD/xIpR1AFAv0=';
if (man.externally_connectable && text.includes(devKey)) problems.push('donations are on but supporter.js still has the DEV public key (npm run make-token -- --new-keypair keys/prod)');

if (problems.length) { console.error('\nNot packaged:\n  - ' + problems.join('\n  - ')); process.exit(1); }
const zip = path.join(root, `offline-pdf-editor-${man.version}-store.zip`);
fs.rmSync(zip, { force: true });
execSync(`cd "${out}" && zip -qr -X "${zip}" .`);
console.log(`\nStore upload ready: ${path.basename(zip)} (${files.length} files, version ${man.version}, donations ${man.externally_connectable ? 'on: ' + man.externally_connectable.matches[0] : 'off'})`);
