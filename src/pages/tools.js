import { loadPdf, renderPage } from '../lib/pdfjs.js';
import { $, $$, toast, downloadBlob, baseName, dropZone, fmtBytes, progress, parseRanges } from '../lib/ui.js';
import { mountNetLog, escapeHtml } from '../lib/netlog.js';
import { runOp } from '../lib/pdfops.js';
import { isPro, getLicense, mountRenewButton, openRenewPage, markPlan, FREE_CAPS } from '../lib/license.js';
import { pdfToImages, ocrPdf } from '../lib/raster.js';
import { zipSync } from 'fflate';

import { applyIcons } from '../lib/icons.js';
applyIcons();
markPlan();
mountNetLog($('#netlog'));
let PRO = false;
async function refreshPlan() {
  const l = await getLicense();
  PRO = l.pro;
  $('#plan').textContent = l.state === 'trial' ? '' : l.pro ? `Pro licence active${l.daysLeft != null ? `, renews in ${l.daysLeft} days` : ''}` : l.state === 'expired' ? 'Pro licence expired, free plan limits apply' : `Free plan: up to ${FREE_CAPS.maxFiles} files and ${FREE_CAPS.maxPages} pages per job`;
}
refreshPlan();
mountRenewButton($('#renewBtn'));
chrome.storage.onChanged.addListener((c) => { if (c.licenseKey) refreshPlan(); });

// ---------- routing ----------
function route() {
  const t = (location.hash || '#organize').slice(1);
  $$('[data-tool]').forEach((s) => (s.hidden = s.dataset.tool !== t));
  $$('#nav a').forEach((a) => a.classList.toggle('active', a.hash === '#' + t));
}
addEventListener('hashchange', route);
route();

function proDialog(feature) {
  const d = document.createElement('dialog');
  d.innerHTML = `<h3>${feature} is a Pro feature</h3><p>Pro unlocks compression, OCR, PDF to images, batch mode and redaction, and removes the caps. Your key is checked on this device; nothing is sent anywhere.</p><form method="dialog" style="display:flex;gap:8px;justify-content:flex-end"><button>Not now</button><a href="options.html#licence" target="_blank"><button type="button">Enter key</button></a><button type="button" class="primary" data-renew>Get Pro</button></form>`;
  d.querySelector('[data-renew]').onclick = () => { openRenewPage('upgrade'); d.close(); };
  document.body.append(d); d.addEventListener('close', () => d.remove()); d.showModal();
}
async function requirePro(feature) { if (PRO || (PRO = await isPro())) return true; proDialog(feature); return false; }
function capCheck(kind, n) {
  if (PRO) return true;
  const cap = FREE_CAPS[kind];
  if (n <= cap) return true;
  proDialog(`More than ${cap} ${kind === 'maxFiles' ? 'files' : kind === 'maxPages' ? 'pages' : 'images'} per job`);
  return false;
}
const readFile = async (f) => new Uint8Array(await f.arrayBuffer());
const isPdf = (f) => /pdf$/i.test(f.type) || /\.pdf$/i.test(f.name);
const zipFiles = (files) => zipSync(Object.fromEntries(files.map((f) => [f.name, [f.bytes, { level: /\.(png|jpe?g|webp)$/i.test(f.name) ? 0 : 6 }]])));
async function guard(btn, prog, fn) {
  btn.disabled = true;
  try { await fn(); } catch (e) { console.error(e); toast(e.message || String(e), 'error', 6000); } finally { btn.disabled = false; prog.done(); }
}

// ---------- organise & merge ----------
const org = { files: [], pages: [], dragFrom: null };
const COLORS = ['#c8283a', '#2563eb', '#16a34a', '#d97706', '#7c3aed', '#0891b2', '#db2777', '#4b5563'];
const orgProg = progress($('#orgProg'));
let thumbIO;
dropZone($('#orgDrop'), { onFiles: addOrgFiles });
async function addOrgFiles(files) {
  files = files.filter(isPdf);
  if (!files.length) return toast('Choose PDF files.', 'error');
  if (!capCheck('maxFiles', org.files.length + files.length)) return;
  for (const f of files) {
    try {
      const bytes = await readFile(f);
      const pdf = await loadPdf(bytes.slice()).promise;
      const fi = org.files.push({ name: f.name, bytes, pdf, color: COLORS[org.files.length % COLORS.length] }) - 1;
      for (let i = 0; i < pdf.numPages; i++) org.pages.push({ file: fi, page: i, rotate: 0, sel: false });
    } catch (e) { toast(`Could not read ${f.name}: ${e.message}`, 'error'); }
  }
  renderOrg();
}
function renderOrg() {
  const grid = $('#orgGrid');
  grid.innerHTML = '';
  thumbIO?.disconnect();
  thumbIO = new IntersectionObserver((ents) => ents.forEach((en) => { if (en.isIntersecting) { thumbIO.unobserve(en.target); drawThumb(en.target); } }), { rootMargin: '400px' });
  org.pages.forEach((p, idx) => {
    const f = org.files[p.file];
    const c = document.createElement('div');
    c.className = 'card' + (p.sel ? ' sel' : '');
    c.draggable = true;
    c.dataset.idx = idx;
    c.innerHTML = `<div class="acts"><button data-a="l" title="Rotate left">↺</button><button data-a="r" title="Rotate right">↻</button><button data-a="d" title="Delete">✕</button></div><div class="thumbwrap"><canvas width="100" height="130"></canvas></div><div class="meta"><span class="file-dot" style="background:${f.color}"></span>${idx + 1} · ${escapeHtml(f.name)} p${p.page + 1}</div>`;
    c._p = p;
    grid.append(c);
    thumbIO.observe(c);
  });
  $('#orgBar').hidden = !org.pages.length;
  const sel = org.pages.filter((p) => p.sel).length;
  $('#orgInfo').textContent = `${org.pages.length} pages from ${org.files.length} file${org.files.length === 1 ? '' : 's'}${sel ? `, ${sel} selected` : ''}`;
}
async function drawThumb(card) {
  const p = card._p, f = org.files[p.file];
  const page = await f.pdf.getPage(p.page + 1);
  const vp = page.getViewport({ scale: 1 });
  const { canvas } = await renderPage(f.pdf, p.page + 1, 260 / Math.max(vp.width, vp.height));
  canvas.style.transform = `rotate(${p.rotate}deg)`;
  card.querySelector('canvas').replaceWith(canvas);
}
$('#orgGrid').addEventListener('click', (e) => {
  const card = e.target.closest('.card'); if (!card) return;
  const idx = +card.dataset.idx, p = org.pages[idx];
  const a = e.target.dataset.a;
  if (a === 'd') { org.pages.splice(idx, 1); return renderOrg(); }
  if (a === 'l' || a === 'r') { p.rotate = (p.rotate + (a === 'l' ? -90 : 90) + 360) % 360; card.querySelector('canvas').style.transform = `rotate(${p.rotate}deg)`; return; }
  p.sel = !p.sel; card.classList.toggle('sel', p.sel);
  const sel = org.pages.filter((x) => x.sel).length;
  $('#orgInfo').textContent = `${org.pages.length} pages from ${org.files.length} files${sel ? `, ${sel} selected` : ''}`;
});
$('#orgGrid').addEventListener('dragstart', (e) => { const c = e.target.closest('.card'); if (!c) return; org.dragFrom = +c.dataset.idx; c.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; });
$('#orgGrid').addEventListener('dragend', () => $$('.card').forEach((c) => c.classList.remove('dragging', 'drop-before')));
$('#orgGrid').addEventListener('dragover', (e) => {
  if (org.dragFrom == null) return;
  e.preventDefault();
  $$('.card.drop-before').forEach((c) => c.classList.remove('drop-before'));
  e.target.closest('.card')?.classList.add('drop-before');
});
$('#orgGrid').addEventListener('drop', (e) => {
  if (org.dragFrom == null) return;
  e.preventDefault(); e.stopPropagation();
  const c = e.target.closest('.card');
  let to = c ? +c.dataset.idx : org.pages.length;
  const [moved] = org.pages.splice(org.dragFrom, 1);
  if (to > org.dragFrom) to--;
  org.pages.splice(to, 0, moved);
  org.dragFrom = null;
  renderOrg();
});
$('#orgSelAll').onclick = () => { const all = org.pages.every((p) => p.sel); org.pages.forEach((p) => (p.sel = !all)); renderOrg(); };
$('#orgDel').onclick = () => { org.pages = org.pages.filter((p) => !p.sel); renderOrg(); };
const rotSel = (d) => { org.pages.forEach((p) => { if (p.sel) p.rotate = (p.rotate + d + 360) % 360; }); renderOrg(); };
$('#orgRotL').onclick = () => rotSel(-90);
$('#orgRotR').onclick = () => rotSel(90);
$('#orgClear').onclick = () => { org.files.forEach((f) => f.pdf.loadingTask.destroy()); org.files = []; org.pages = []; renderOrg(); };
$('#orgSave').onclick = () => guard($('#orgSave'), orgProg, async () => {
  if (!org.pages.length) return;
  if (!capCheck('maxPages', org.pages.length)) return;
  const out = await runOp('assemble', { files: org.files.map((f) => f.bytes), pages: org.pages.map(({ file, page, rotate }) => ({ file, page, rotate })) }, (f, l) => orgProg.set(f, l));
  const name = org.files.length > 1 ? 'merged.pdf' : baseName(org.files[0].name) + '-edited.pdf';
  downloadBlob(out, name);
  toast(`Saved ${name} (${fmtBytes(out.byteLength)})`, 'ok');
});

// ---------- split ----------
const split = {};
const splitProg = progress($('#splitProg'));
dropZone($('#splitDrop'), { multiple: false, onFiles: async ([f]) => {
  if (!isPdf(f)) return toast('Choose a PDF.', 'error');
  split.name = f.name; split.bytes = await readFile(f);
  split.count = await runOp('pageCount', { bytes: split.bytes });
  $('#splitInfo').textContent = `${f.name}: ${split.count} pages`;
  $('#splitOpts').hidden = false;
} });
$('#splitRun').onclick = () => guard($('#splitRun'), splitProg, async () => {
  const mode = $('input[name=splitMode]:checked').value, n = split.count;
  let groups;
  if (mode === 'each') groups = [...Array(n).keys()].map((i) => [i]);
  else if (mode === 'every') { const k = Math.max(1, +$('#splitN').value); groups = []; for (let i = 0; i < n; i += k) groups.push([...Array(Math.min(k, n - i)).keys()].map((j) => i + j)); }
  else if (mode === 'ranges') groups = $('#splitRanges').value.split(',').filter((s) => s.trim()).map((r) => parseRanges(r, n));
  else groups = [parseRanges($('#splitExtract').value, n)];
  if (!groups.length || groups.some((g) => !g.length)) throw new Error('Enter the pages to split.');
  if (!capCheck('maxPages', groups.flat().length)) return;
  const outs = await runOp('split', { bytes: split.bytes, groups }, (f, l) => splitProg.set(f, l));
  const b = baseName(split.name);
  if (outs.length === 1) downloadBlob(outs[0], `${b}-pages.pdf`);
  else downloadBlob(zipFiles(outs.map((bytes, i) => ({ name: `${b}-part${String(i + 1).padStart(3, '0')}.pdf`, bytes }))), `${b}-split.zip`, 'application/zip');
  toast(`Created ${outs.length} file${outs.length > 1 ? 's' : ''}`, 'ok');
});

// ---------- images to PDF ----------
let images = [];
const imgProg = progress($('#imgProg'));
dropZone($('#imgDrop'), { accept: 'image/*', onFiles: (files) => {
  files = files.filter((f) => f.type.startsWith('image/'));
  images.push(...files.map((f) => ({ file: f, url: URL.createObjectURL(f) })));
  renderImgs();
} });
function renderImgs() {
  $('#imgList').innerHTML = images.map((im, i) => `<div class="it" data-i="${i}"><img src="${im.url}" alt=""><div class="acts"><button data-a="u" title="Move left">←</button><button data-a="dn" title="Move right">→</button><button data-a="x" title="Remove">✕</button></div></div>`).join('');
  $('#imgOpts').hidden = !images.length;
}
$('#imgList').addEventListener('click', (e) => {
  const i = +e.target.closest('.it')?.dataset.i, a = e.target.dataset.a;
  if (a === 'x') images.splice(i, 1);
  if (a === 'u' && i > 0) [images[i - 1], images[i]] = [images[i], images[i - 1]];
  if (a === 'dn' && i < images.length - 1) [images[i + 1], images[i]] = [images[i], images[i + 1]];
  renderImgs();
});
$('#imgClear').onclick = () => { images = []; renderImgs(); };
$('#imgRun').onclick = () => guard($('#imgRun'), imgProg, async () => {
  if (!capCheck('maxImages', images.length)) return;
  const payload = await Promise.all(images.map(async (im) => ({ bytes: await readFile(im.file), type: im.file.type })));
  const out = await runOp('imagesToPdf', { images: payload, pageSize: $('#imgSize').value, margin: +$('#imgMargin').value }, (f, l) => imgProg.set(f, l));
  downloadBlob(out, 'images.pdf');
  toast(`Saved images.pdf (${fmtBytes(out.byteLength)})`, 'ok');
});

// ---------- single-file pro tools ----------
function singleFile(prefix, label) {
  const st = {};
  dropZone($(`#${prefix}Drop`), { multiple: false, onFiles: async ([f]) => {
    if (!isPdf(f)) return toast('Choose a PDF.', 'error');
    st.name = f.name; st.bytes = await readFile(f);
    st.count = await runOp('pageCount', { bytes: st.bytes }).catch(() => '?');
    $(`#${prefix}Info`).textContent = `${f.name}: ${st.count} pages, ${fmtBytes(st.bytes.byteLength)}`;
    $(`#${prefix}Opts`).hidden = false;
  } });
  return st;
}

const cmp = singleFile('cmp');
const cmpProg = progress($('#cmpProg'));
$('#cmpRun').onclick = () => guard($('#cmpRun'), cmpProg, async () => {
  if (!(await requirePro('Compression'))) return;
  const r = await runOp('compress', { bytes: cmp.bytes, level: $('input[name=cmpLevel]:checked').value, stripMetadata: $('#cmpStrip').checked }, (f, l) => cmpProg.set(f, l));
  const before = cmp.bytes.byteLength, after = r.bytes.byteLength;
  $('#cmpResult').textContent = r.improved ? `${fmtBytes(before)} → ${fmtBytes(after)} (${Math.round((1 - after / before) * 100)}% smaller, ${r.changed} images recompressed).` : 'This file is already well optimised; the original is kept.';
  downloadBlob(r.bytes, baseName(cmp.name) + '-compressed.pdf');
});

const ti = singleFile('ti');
const tiProg = progress($('#tiProg'));
$('#tiRun').onclick = () => guard($('#tiRun'), tiProg, async () => {
  if (!(await requirePro('PDF to images'))) return;
  const pages = $('#tiPages').value.trim() ? parseRanges($('#tiPages').value, ti.count) : undefined;
  const files = await pdfToImages(ti.bytes, { dpi: +$('#tiDpi').value, format: $('#tiFormat').value, pages, baseName: baseName(ti.name) }, (f, l) => tiProg.set(f, l));
  if (files.length === 1) downloadBlob(files[0].bytes, files[0].name, $('#tiFormat').value);
  else downloadBlob(zipFiles(files), baseName(ti.name) + '-images.zip', 'application/zip');
  toast(`Exported ${files.length} image${files.length > 1 ? 's' : ''}`, 'ok');
});

const ocr = singleFile('ocr');
const ocrProg = progress($('#ocrProg'));
$('#ocrRun').onclick = () => guard($('#ocrRun'), ocrProg, async () => {
  if (!(await requirePro('OCR'))) return;
  ocrProg.set(0, 'Loading the OCR engine…');
  const r = await ocrPdf(ocr.bytes, { skipPagesWithText: $('#ocrSkip').checked }, (f, l) => ocrProg.set(f, l));
  $('#ocrResult').textContent = r.pagesProcessed ? `Recognised ${r.words} words on ${r.pagesProcessed} page${r.pagesProcessed > 1 ? 's' : ''}.` : 'Every page already had text, so nothing needed OCR. Untick "Skip pages" to force it.';
  if (r.pagesProcessed) downloadBlob(r.bytes, baseName(ocr.name) + '-searchable.pdf');
});

// ---------- batch ----------
let batch = [];
const batchProg = progress($('#batchProg'));
dropZone($('#batchDrop'), { onFiles: (files) => { batch.push(...files.filter(isPdf)); renderBatch(); } });
function renderBatch() {
  $('#batchList').innerHTML = batch.map((f) => `<li>${escapeHtml(f.name)} <span class="muted">${fmtBytes(f.size)}</span></li>`).join('');
  $('#batchOpts').hidden = !batch.length;
}
$('#batchClear').onclick = () => { batch = []; renderBatch(); };
$('#batchRun').onclick = () => guard($('#batchRun'), batchProg, async () => {
  if (!(await requirePro('Batch mode'))) return;
  const op = $('#batchOp').value, results = [];
  if (op === 'merge') {
    const files = await Promise.all(batch.map(readFile));
    const counts = await Promise.all(files.map((bytes) => runOp('pageCount', { bytes })));
    const pages = counts.flatMap((n, fi) => [...Array(n).keys()].map((page) => ({ file: fi, page, rotate: 0 })));
    downloadBlob(await runOp('assemble', { files, pages }, (f, l) => batchProg.set(f, l)), 'merged.pdf');
    return toast(`Merged ${batch.length} files`, 'ok');
  }
  let saved = 0;
  for (let i = 0; i < batch.length; i++) {
    const f = batch[i], b = baseName(f.name), bytes = await readFile(f);
    const step = (fr, l) => batchProg.set((i + fr) / batch.length, `${f.name}: ${l || ''}`);
    try {
      if (op.startsWith('compress')) {
        const r = await runOp('compress', { bytes, level: op === 'compress-strong' ? 'strong' : 'balanced' }, step);
        saved += bytes.byteLength - r.bytes.byteLength;
        results.push({ name: b + '-compressed.pdf', bytes: r.bytes });
      } else if (op === 'ocr') {
        results.push({ name: b + '-searchable.pdf', bytes: (await ocrPdf(bytes, {}, step)).bytes });
      } else if (op === 'toimages') {
        for (const im of await pdfToImages(bytes, { dpi: 150, baseName: b }, step)) results.push({ name: `${b}/${im.name}`, bytes: im.bytes });
      }
    } catch (e) { toast(`${f.name}: ${e.message}`, 'error'); }
  }
  downloadBlob(zipFiles(results), `offline-pdf-batch-${op}.zip`, 'application/zip');
  toast(op.startsWith('compress') ? `Done. Saved ${fmtBytes(Math.max(0, saved))} in total.` : `Done: ${batch.length} files processed.`, 'ok');
});
