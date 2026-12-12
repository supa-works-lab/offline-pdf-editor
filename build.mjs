// Build script: bundles the extension into dist/ with every dependency vendored locally.
// No CDN, no remote code: everything the extension runs ships inside the package.
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const root = path.dirname(new URL(import.meta.url).pathname);
const out = process.env.OUTDIR ? path.resolve(process.env.OUTDIR) : path.join(root, 'dist');

// Licence website (the only party that can hand a key to the extension)
const licCfg = JSON.parse(fs.readFileSync(path.join(root, 'licence.config.json'), 'utf8'));
const LICENCE_ORIGIN = new URL(process.env.LICENCE_ORIGIN || licCfg.origin).origin;
const LICENCE_RENEW_URL = process.env.LICENCE_RENEW_URL || licCfg.renewUrl;
const nm = (p) => path.join(root, 'node_modules', p);
const watch = process.argv.includes('--watch');

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

function copy(src, dest) {
  const d = path.join(out, dest);
  fs.mkdirSync(path.dirname(d), { recursive: true });
  fs.cpSync(src, d, { recursive: true });
}

// Static files
{
  const man = JSON.parse(fs.readFileSync(path.join(root, 'src/manifest.json'), 'utf8'));
  man.externally_connectable = { matches: [LICENCE_ORIGIN + '/*'] };
  fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(man, null, 2));
}
copy(path.join(root, 'src/icons'), 'icons');
for (const f of fs.readdirSync(path.join(root, 'src/pages'))) {
  if (f.endsWith('.html') || f.endsWith('.css')) copy(path.join(root, 'src/pages', f), f);
}

// pdf.js assets
copy(nm('pdfjs-dist/build/pdf.worker.min.mjs'), 'vendor/pdfjs/pdf.worker.min.mjs');
copy(nm('pdfjs-dist/cmaps'), 'vendor/pdfjs/cmaps');
copy(nm('pdfjs-dist/standard_fonts'), 'vendor/pdfjs/standard_fonts');
copy(nm('pdfjs-dist/wasm'), 'vendor/pdfjs/wasm');
copy(nm('pdfjs-dist/iccs'), 'vendor/pdfjs/iccs');
copy(nm('pdfjs-dist/web/pdf_viewer.css'), 'vendor/pdfjs/pdf_viewer.css');
copy(nm('pdfjs-dist/web/images'), 'vendor/pdfjs/images');

// Tesseract (OCR) assets: worker, LSTM cores (wasm embedded), English model
copy(nm('tesseract.js/dist/worker.min.js'), 'vendor/tesseract/worker.min.js');
for (const f of ['tesseract-core-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js', 'tesseract-core-relaxedsimd-lstm.wasm.js']) {
  copy(nm('tesseract.js-core/' + f), 'vendor/tesseract/core/' + f);
}
copy(nm('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz'), 'vendor/tesseract/lang/eng.traineddata.gz');

// Licences of bundled third-party code
const lic = ['pdfjs-dist', 'pdf-lib', 'tesseract.js', 'tesseract.js-core', 'fflate', '@pdf-lib/fontkit', 'lucide-static'];
let txt = 'Third-party software bundled in this extension\n\n';
for (const p of lic) {
  const dir = nm(p);
  const f = fs.readdirSync(dir).find((x) => /^licen[cs]e/i.test(x));
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json')));
  txt += `==== ${p} ${pkg.version} (${pkg.license}) ====\n` + (f ? fs.readFileSync(path.join(dir, f), 'utf8') : '') + '\n\n';
}
fs.writeFileSync(path.join(out, 'THIRD_PARTY_LICENSES.txt'), txt);

const opts = {
  bundle: true,
  format: 'esm',
  target: 'chrome120',
  minify: !watch,
  sourcemap: watch ? 'inline' : false,
  legalComments: 'external',
  outdir: out,
  entryPoints: {
    background: 'src/background.js',
    viewer: 'src/pages/viewer.js',
    tools: 'src/pages/tools.js',
    options: 'src/pages/options.js',
    'pdfops.worker': 'src/lib/pdfops.worker.js',
  },
  logLevel: 'info',
  loader: { '.svg': 'text' },
  define: { __LICENCE_ORIGIN__: JSON.stringify(LICENCE_ORIGIN), __LICENCE_RENEW_URL__: JSON.stringify(LICENCE_RENEW_URL) },
};
// Content script must be a classic script (no ESM)
const csOpts = { bundle: true, format: 'iife', target: 'chrome120', minify: !watch, outdir: path.join(out, 'content'), entryPoints: ['src/content/takeover.js'], logLevel: 'info' };

if (watch) {
  (await esbuild.context(opts)).watch();
  (await esbuild.context(csOpts)).watch();
} else {
  await esbuild.build(opts);
  await esbuild.build(csOpts);
}
