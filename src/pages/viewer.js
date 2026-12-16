import { pdfjsLib, loadPdf, renderPage } from '../lib/pdfjs.js';
import { EventBus, PDFViewer, PDFLinkService, PDFFindController } from 'pdfjs-dist/web/pdf_viewer.mjs';
import { $, $$, toast, downloadBlob, baseName, dropZone, fmtBytes } from '../lib/ui.js';
import { mountNetLog, escapeHtml } from '../lib/netlog.js';
import { saveDraft, loadDraft, listDrafts, deleteDraft, newId } from '../lib/drafts.js';
import { applyIcons, icon } from '../lib/icons.js';
import { isDefaultViewer, setDefaultViewer } from '../lib/takeover.js';
import { ocrPdf, pdfToImages, extractImages } from '../lib/raster.js';
import { runOp } from '../lib/pdfops.js';
import { parseRanges } from '../lib/ui.js';
import { zipSync } from 'fflate';
import { toolDialog } from './tooldialog.js';
import { pageTools, tryRepair } from './pagetools.js';
import { BROWSER, applyBrowserName } from '../lib/browser.js';
import { noteActive, noteFileOpened, noteToolUsed } from '../lib/usage.js';
noteActive();

const { AnnotationEditorType: ET, AnnotationEditorParamsType: EP } = pdfjsLib;
applyIcons();
applyBrowserName();
mountNetLog($('#netlog'));

// ---------- viewer setup ----------
const container = $('#viewerContainer');
const eventBus = new EventBus();
const linkService = new PDFLinkService({ eventBus });
const findController = new PDFFindController({ eventBus, linkService });
const pdfViewer = new PDFViewer({
  container,
  eventBus,
  linkService,
  findController,
  annotationMode: pdfjsLib.AnnotationMode.ENABLE_FORMS,
  annotationEditorMode: ET.NONE,
  imageResourcesPath: 'vendor/pdfjs/images/',
  enableHighlightFloatingButton: false,
});
linkService.setViewer(pdfViewer);
window.PDFViewerApplication = { pdfViewer, eventBus }; // handy for debugging and tests

const state = window.PDFViewerApplication.state = { pdf: null, bytes: null, name: 'document.pdf', draftId: null, dirty: false, redactions: new Map(), mode: ET.NONE, history: [], custom: null, textCache: new Map() };

// ---------- open ----------
async function openBytes(bytes, name = 'document.pdf', { draftId = null, persist = true, keepView = null, dirty = false, protection, repaired = false } = {}) {
  try {
    exitCustom();
    if (!keepView) state.history = [];
    state.pendingView = keepView;
    if (state.pdf) { const old = state.pdf; state.pdf = null; pdfViewer.setDocument(null); linkService.setDocument(null); await old.loadingTask.destroy().catch(() => {}); }
    // pdf.js transfers the buffer to its worker, so keep our own copy for drafts
    const copy = bytes.slice();
    if (!keepView) state.protection = protection || null;
    if (hasEncryptMarker(copy)) {
      // Decrypt into a working copy so every tool can edit it; the password is put back on save.
      const info = await runOp('isEncrypted', { bytes: copy.slice() });
      if (info.encrypted) {
        let pw = '', bad = false;
        for (;;) {
          if (info.needsPassword) { pw = await askPassword(name, bad); if (pw == null) return; }
          try { bytes = await runOp('unlock', { bytes: copy.slice(), password: pw }); break; }
          catch (e) { if (e.code !== 'PASSWORD' || !info.needsPassword) throw e; bad = true; }
        }
        state.protection = { userPassword: pw || null, rawPermissions: info.P, inherited: true };
        return openBytes(bytes, name, { draftId, persist, keepView, dirty, protection: state.protection });
      }
    }
    // Give pdf.js its own copy: it transfers the buffer to its worker, which would leave the
    // caller's array empty (that emptied recent-file drafts saved right after an edit).
    const pdf = await loadPdf(bytes.slice()).promise;
    state.pdf = pdf; state.name = name; state.redactions.clear(); state.dirty = dirty; state.bytes = copy;
    state.textCache = new Map();
    pdfViewer.setDocument(pdf);
    linkService.setDocument(pdf, null);
    document.title = `${name} – Offline PDF Editor`;
    $('#empty').hidden = true;
    document.body.classList.remove('no-doc');
    $('#pageCount').textContent = `/ ${pdf.numPages}`;
    $('#pageNum').max = pdf.numPages;
    $$('.topbar [disabled]').forEach((b) => (b.disabled = false));
    buildThumbs(pdf);
    pdf.annotationStorage.onSetModified = () => { state.dirty = true; scheduleDraft(); };
    const fieldObjects = await pdf.getFieldObjects().catch(() => null);
    if (!keepView && fieldObjects && Object.keys(fieldObjects).length) toast('This PDF has form fields. Click a field to fill it in.');
    state.draftId = draftId || newId();
    updateUndo();
    updateProtection();
    if (state.openToolsAfterLoad) { state.openToolsAfterLoad = false; $('#toolsPanel').hidden = false; }
    if (persist) { saveDraft(state.draftId, copy, { name }).then(pruneDrafts).catch(() => {}); noteFileOpened(); }
  } catch (e) {
    console.error(e);
    // a damaged file: try to rebuild it before giving up
    if (!repaired && !keepView && bytes?.length && e?.name !== 'PasswordException') {
      busy(true, 'This file looks damaged. Repairing…');
      const fixed = await tryRepair(runOp, bytes).finally(() => busy(false));
      if (fixed) { toast('This file was damaged. A repaired copy is open; save it to keep the fix.', 'ok', 7000); return openBytes(fixed, name, { draftId, persist, dirty: true, repaired: true }); }
    }
    toast('Could not open this file: ' + (e.message || e), 'error', 6000);
  }
}

function hasEncryptMarker(bytes) {
  const needle = [47, 69, 110, 99, 114, 121, 112, 116]; // "/Encrypt"
  outer: for (let i = 0, n = bytes.length - needle.length; i <= n; i++) {
    if (bytes[i] !== 47) continue;
    for (let k = 1; k < needle.length; k++) if (bytes[i + k] !== needle[k]) continue outer;
    return true;
  }
  return false;
}
function askPassword(name, wrong) {
  return new Promise((resolve) => {
    const d = document.createElement('dialog');
    d.className = 'pw-dialog';
    d.innerHTML = `<form method="dialog"><h3>${icon('lock')} Password required</h3><p class="muted"></p><input type="password" name="pw" autocomplete="current-password" required autofocus><p class="err" ${wrong ? '' : 'hidden'}>That password is not correct.</p><div class="row"><button type="button" data-cancel>Cancel</button><button value="ok" class="primary">Open</button></div></form>`;
    d.querySelector('.muted').textContent = `“${name}” is password protected. The password is checked on this device only.`;
    d.querySelector('[data-cancel]').onclick = () => d.close('cancel');
    document.body.append(d);
    d.addEventListener('close', () => { const v = d.returnValue === 'ok' ? d.querySelector('input').value : null; d.remove(); resolve(v); });
    d.showModal();
  });
}

async function openFile(file) {
  if (!/pdf$/i.test(file.type) && !/\.pdf$/i.test(file.name)) return toast('That is not a PDF. Use Tools → Images to PDF for pictures.', 'error');
  openBytes(new Uint8Array(await file.arrayBuffer()), file.name);
}

const fileInput = dropZone($('#dz'), { multiple: false, onFiles: ([f]) => openFile(f) });
$('#btnOpen').onclick = () => fileInput.click();
container.addEventListener('dragover', (e) => e.preventDefault());
container.addEventListener('drop', (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) openFile(f); });

// ---------- drafts (OPFS) ----------
let draftTimer;
function scheduleDraft() {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(async () => {
    if (!state.pdf || !state.dirty) return;
    try { await saveDraft(state.draftId, await docBytes(), { name: state.name, edited: true }); } catch {}
  }, 4000);
}
async function pruneDrafts() {
  const list = await listDrafts();
  for (const d of list.slice(20)) await deleteDraft(d.id);
}
async function showRecent() {
  let list = await listDrafts().catch(() => []);
  // Drafts written empty by an earlier bug cannot be opened: drop them quietly.
  for (const d of list.filter((x) => !x.size)) deleteDraft(d.id).catch(() => {});
  list = list.filter((x) => x.size > 0);
  const box = $('#recent');
  if (!list.length) { box.innerHTML = ''; return; }
  box.innerHTML = '<h4>Recent on this device</h4><div class="list">' + list.slice(0, 6).map((d) => `<div class="item" data-id="${d.id}"><span class="doc-ic">${icon(d.edited ? 'file-pen' : 'file-text')}</span><span class="meta"><div class="name">${escapeHtml(d.name)}</div><div class="sub">${d.edited ? 'Edited · ' : ''}${fmtBytes(d.size)} · ${new Date(d.savedAt).toLocaleDateString()}</div></span><button title="Forget this file">${icon('x')}</button></div>`).join('') + '</div>';
  $$('.item', box).forEach((el) => el.addEventListener('click', async (e) => {
    if (e.target.closest('button')) { e.stopPropagation(); await deleteDraft(el.dataset.id); return showRecent(); }
    try {
      const { bytes, meta } = await loadDraft(el.dataset.id);
      if (!bytes.byteLength) throw new Error('empty');
      openBytes(bytes, meta.name, { draftId: meta.id, persist: false });
    } catch {
      await deleteDraft(el.dataset.id);
      toast('That copy is no longer available on this device. Open the original file again.', 'error', 6000);
      showRecent();
    }
  }));
}

// ---------- navigation, zoom, search ----------
eventBus.on('pagesinit', () => {
  const v = state.pendingView;
  state.pendingView = null;
  if (!v) { pdfViewer.currentScaleValue = innerWidth < 900 ? 'page-width' : 'auto'; return; }
  pdfViewer.currentScaleValue = v.scale;
  pdfViewer.currentPageNumber = Math.min(v.page, state.pdf.numPages);
  requestAnimationFrame(() => { container.scrollTop = v.top; container.scrollLeft = v.left; });
});
eventBus.on('pagechanging', ({ pageNumber }) => {
  $('#pageNum').value = pageNumber;
  $('#tpPageNo').textContent = pageNumber;
  $$('.thumb').forEach((t, i) => t.classList.toggle('current', i + 1 === pageNumber));
  $$('.thumb')[pageNumber - 1]?.scrollIntoView({ block: 'nearest' });
});
eventBus.on('scalechanging', ({ presetValue, scale }) => {
  const sel = $('#zoom');
  const v = presetValue || String(+scale.toFixed(2));
  if (![...sel.options].some((o) => o.value === v)) { $('#customZoom')?.remove(); sel.add(Object.assign(new Option(Math.round(scale * 100) + '%', v), { id: 'customZoom' })); }
  sel.value = v;
});
$('#pageNum').onchange = (e) => { pdfViewer.currentPageNumber = Math.min(Math.max(1, +e.target.value), state.pdf.numPages); };
$('#btnPrev').onclick = () => pdfViewer.previousPage();
$('#btnNext').onclick = () => pdfViewer.nextPage();
$('#zoom').onchange = (e) => { pdfViewer.currentScaleValue = e.target.value; };
$('#btnZoomIn').onclick = () => pdfViewer.increaseScale();
$('#btnZoomOut').onclick = () => pdfViewer.decreaseScale();
$('#btnRotate').onclick = () => { pdfViewer.pagesRotation = (pdfViewer.pagesRotation + 90) % 360; };
$('#btnSidebar').onclick = () => { $('#sidebar').hidden = !$('#sidebar').hidden; };

function find(again, findPrevious = false) {
  eventBus.dispatch('find', { source: null, type: again ? 'again' : '', query: $('#findInput').value, caseSensitive: false, entireWord: false, highlightAll: true, findPrevious, matchDiacritics: false });
}
$('#findInput').addEventListener('input', () => find(false));
$('#findInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') find(true, e.shiftKey); });
$('#findNext').onclick = () => find(true);
$('#findPrev').onclick = () => find(true, true);
eventBus.on('updatefindmatchescount', ({ matchesCount }) => { $('#findStatus').textContent = matchesCount.total ? `${matchesCount.current} of ${matchesCount.total}` : ''; });
eventBus.on('updatefindcontrolstate', ({ state: s, matchesCount }) => {
  if (s === 1) $('#findStatus').textContent = 'No matches';
  else if (matchesCount?.total) $('#findStatus').textContent = `${matchesCount.current} of ${matchesCount.total}`;
});

// ---------- thumbnails ----------
let thumbObserver;
function buildThumbs(pdf) {
  const box = $('#thumbs');
  box.innerHTML = '';
  thumbObserver?.disconnect();
  thumbObserver = new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (!en.isIntersecting || en.target.dataset.done) continue;
      en.target.dataset.done = '1';
      const n = +en.target.dataset.page;
      pdf.getPage(n).then(async (page) => {
        const vp = page.getViewport({ scale: 1 });
        const { canvas } = await renderPage(pdf, n, 240 / vp.width);
        en.target.querySelector('canvas').replaceWith(canvas);
      }).catch(() => {});
    }
  }, { root: $('#sidebar'), rootMargin: '300px' });
  for (let i = 1; i <= pdf.numPages; i++) {
    const t = document.createElement('div');
    t.className = 'thumb' + (i === 1 ? ' current' : '');
    t.dataset.page = i;
    t.innerHTML = `<canvas width="120" height="160"></canvas>${i}`;
    t.onclick = () => { pdfViewer.currentPageNumber = i; };
    box.append(t);
    thumbObserver.observe(t);
  }
}

// ---------- annotation editing ----------
const editButtons = $$('#editTools [data-mode]');
async function setMode(mode) {
  if (state.redacting) exitRedact();
  if (state.custom) exitCustom();
  state.mode = mode;
  editButtons.forEach((b) => b.classList.toggle('active', +b.dataset.mode === mode));
  if (pdfViewer.annotationEditorMode === mode) { renderParams(mode); return; }
  const changed = new Promise((r) => { const h = () => { eventBus.off('annotationeditormodechanged', h); r(); }; eventBus.on('annotationeditormodechanged', h); setTimeout(r, 800); });
  pdfViewer.annotationEditorMode = { mode };
  await changed;
  renderParams(mode);
}
editButtons.forEach((b) => b.addEventListener('click', async () => {
  const mode = +b.dataset.mode;
  await setMode(mode);
  if (mode === ET.STAMP) eventBus.dispatch('switchannotationeditorparams', { source: null, type: EP.CREATE, value: {} });
}));

const params = { inkColor: '#1a237e', inkThickness: 2, textColor: '#000000', textSize: 14, hlColor: '#fff066' };
function setParam(type, value) { eventBus.dispatch('switchannotationeditorparams', { source: null, type, value }); }
function renderParams(mode) {
  const box = $('#editParams');
  box.innerHTML = '';
  const color = (val, type, key) => { const i = Object.assign(document.createElement('input'), { type: 'color', value: val, title: 'Colour' }); i.oninput = () => { params[key] = i.value; setParam(type, i.value); }; box.append(i); };
  const range = (val, min, max, type, key, title) => { const i = Object.assign(document.createElement('input'), { type: 'range', min, max, value: val, title }); i.oninput = () => { params[key] = +i.value; setParam(type, +i.value); }; box.append(i); };
  if (mode === ET.INK) { color(params.inkColor, EP.INK_COLOR, 'inkColor'); range(params.inkThickness, 1, 20, EP.INK_THICKNESS, 'inkThickness', 'Thickness'); setParam(EP.INK_COLOR, params.inkColor); setParam(EP.INK_THICKNESS, params.inkThickness); }
  if (mode === ET.FREETEXT) { color(params.textColor, EP.FREETEXT_COLOR, 'textColor'); range(params.textSize, 6, 72, EP.FREETEXT_SIZE, 'textSize', 'Text size'); setParam(EP.FREETEXT_COLOR, params.textColor); setParam(EP.FREETEXT_SIZE, params.textSize); }
  if (mode === ET.HIGHLIGHT) {
    for (const c of ['#fff066', '#a6f0a0', '#9fd8ff', '#ffb3c7']) {
      const b = document.createElement('button');
      b.style.cssText = `background:${c};width:22px;height:22px;padding:0;${params.hlColor === c ? 'outline:2px solid var(--ink)' : ''}`;
      b.onclick = () => { params.hlColor = c; setParam(EP.HIGHLIGHT_COLOR, c); renderParams(mode); };
      box.append(b);
    }
    setParam(EP.HIGHLIGHT_COLOR, params.hlColor);
  }
}

// ---------- signatures ----------
const sigDlg = $('#signDialog');
const sigCanvas = $('#sigCanvas');
let sigTab = 'draw', sigDirty = false, sigSelected = null;
(function setupDrawPad() {
  const g = sigCanvas.getContext('2d');
  let drawing = false, last;
  const pos = (e) => { const r = sigCanvas.getBoundingClientRect(); return [(e.clientX - r.left) * (sigCanvas.width / r.width), (e.clientY - r.top) * (sigCanvas.height / r.height)]; };
  sigCanvas.addEventListener('pointerdown', (e) => { drawing = true; last = pos(e); sigCanvas.setPointerCapture(e.pointerId); });
  sigCanvas.addEventListener('pointermove', (e) => {
    if (!drawing) return;
    const p = pos(e);
    g.strokeStyle = $('#sigColor').value; g.lineWidth = 2.6; g.lineCap = g.lineJoin = 'round';
    g.beginPath(); g.moveTo(...last); g.lineTo(...p); g.stroke();
    last = p; sigDirty = true;
  });
  sigCanvas.addEventListener('pointerup', () => (drawing = false));
  $('#sigClear').onclick = () => { g.clearRect(0, 0, sigCanvas.width, sigCanvas.height); sigDirty = false; };
})();
function drawTyped() {
  const c = $('#sigTypeCanvas'), g = c.getContext('2d');
  g.clearRect(0, 0, c.width, c.height);
  const fam = $('#sigFont').value;
  g.fillStyle = $('#sigColor').value;
  g.font = `${fam === 'serif' ? 'italic ' : ''}64px ${fam}`;
  g.textBaseline = 'middle';
  const t = $('#sigText').value;
  const w = g.measureText(t).width;
  if (w > c.width - 20) g.font = `${fam === 'serif' ? 'italic ' : ''}${Math.floor(64 * (c.width - 20) / w)}px ${fam}`;
  g.fillText(t, 10, c.height / 2);
}
$('#sigText').oninput = drawTyped;
$('#sigFont').onchange = drawTyped;
$$('#signDialog [data-tab]').forEach((b) => b.onclick = () => {
  sigTab = b.dataset.tab;
  $$('#signDialog [data-tab]').forEach((x) => x.classList.toggle('active', x === b));
  $$('#signDialog [data-pane]').forEach((p) => (p.hidden = p.dataset.pane !== sigTab));
  if (sigTab === 'saved') renderSavedSigs();
});
async function renderSavedSigs() {
  const { signatures = [] } = await chrome.storage.local.get('signatures');
  const box = $('#sigSaved');
  box.innerHTML = signatures.length ? '' : '<p class="muted">No saved signatures yet.</p>';
  signatures.forEach((s, i) => {
    const d = document.createElement('div');
    d.className = 'sig' + (sigSelected === i ? ' sel' : '');
    d.innerHTML = `<img src="${s}" alt="signature"><button title="Delete">✕</button>`;
    d.onclick = (e) => {
      if (e.target.closest('button')) { signatures.splice(i, 1); chrome.storage.local.set({ signatures }).then(renderSavedSigs); return; }
      sigSelected = i; renderSavedSigs();
    };
    box.append(d);
  });
}
function trimCanvas(src) {
  const g = src.getContext('2d');
  const { data, width, height } = g.getImageData(0, 0, src.width, src.height);
  let x0 = width, y0 = height, x1 = 0, y1 = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (data[(y * width + x) * 4 + 3] > 10) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  if (x1 <= x0) return null;
  const pad = 6, c = document.createElement('canvas');
  c.width = x1 - x0 + pad * 2; c.height = y1 - y0 + pad * 2;
  c.getContext('2d').drawImage(src, x0 - pad, y0 - pad, c.width, c.height, 0, 0, c.width, c.height);
  return c;
}
$('#btnSign').onclick = () => { sigSelected = null; sigDlg.showModal(); };
$('#sigCancel').onclick = () => sigDlg.close();
$('#sigInsert').onclick = async () => {
  let dataUrl;
  if (sigTab === 'saved') {
    const { signatures = [] } = await chrome.storage.local.get('signatures');
    dataUrl = signatures[sigSelected];
    if (!dataUrl) return toast('Pick a saved signature first.');
  } else {
    const c = trimCanvas(sigTab === 'draw' ? sigCanvas : $('#sigTypeCanvas'));
    if (!c) return toast(sigTab === 'draw' ? 'Draw your signature first.' : 'Type your name first.');
    dataUrl = c.toDataURL('image/png');
    if ($('#sigRemember').checked) {
      const { signatures = [] } = await chrome.storage.local.get('signatures');
      if (!signatures.includes(dataUrl)) await chrome.storage.local.set({ signatures: [dataUrl, ...signatures].slice(0, 6) });
    }
  }
  sigDlg.close();
  await insertImage(dataUrl, 'signature.png');
  toast('Signature added. Drag it into place and resize it from the corners.');
};
async function insertImage(dataUrl, name) {
  const blob = await (await fetch(dataUrl)).blob(); // data: URL, stays local
  const file = new File([blob], name, { type: 'image/png' });
  await setMode(ET.STAMP);
  eventBus.dispatch('switchannotationeditorparams', { source: null, type: EP.CREATE, value: { bitmapFile: file } });
}

// ---------- redaction ----------
$('#btnRedact').onclick = async () => {
  if (state.redacting) return exitRedact();
  exitCustom();
  await setMode(ET.NONE);
  state.redacting = true; $('#toolsPanel [data-tool=redact]')?.classList.add('on');
  document.body.classList.add('redacting');
  $('#btnRedact').classList.add('active');
  $('#redactBar').hidden = false;
  pdfViewer._pages.forEach((pv, i) => attachRedactLayer(pv.div, i));
};
function exitRedact() {
  state.redacting = false; $('#toolsPanel [data-tool=redact]')?.classList.remove('on');
  document.body.classList.remove('redacting');
  $('#btnRedact').classList.remove('active');
  $('#redactBar').hidden = true;
}
$('#redactDone').onclick = exitRedact;
const hasMarks = () => [...state.redactions.values()].some((r) => r.length);
const redactionMarks = () => [...state.redactions.entries()].filter(([, r]) => r.length).map(([pageIndex, rects]) => ({ pageIndex, rects }));
$('#redactApply').onclick = async () => {
  if (!hasMarks()) return toast('Drag a box over something first.');
  const marks = redactionMarks();
  const out = await applyChange('Redact', (b) => runOp('redact', { bytes: b, marks }), { keepMode: false });
  if (out) { exitRedact(); toast('Redacted. The marked content is gone from the file; Undo is available until you close it.', 'ok', 6000); }
};
$('#redactClear').onclick = () => { state.redactions.clear(); $$('.redact-layer').forEach((l) => (l.innerHTML = '')); };
eventBus.on('pagerendered', ({ pageNumber, source }) => { if (state.redactions.get(pageNumber - 1)?.length || state.redacting) attachRedactLayer(source.div, pageNumber - 1); });
function attachRedactLayer(pageDiv, index) {
  let layer = pageDiv.querySelector(':scope > .redact-layer');
  if (!layer) {
    layer = document.createElement('div');
    layer.className = 'redact-layer';
    pageDiv.append(layer);
    let start, box;
    const frac = (e) => { const r = layer.getBoundingClientRect(); return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))]; };
    layer.addEventListener('pointerdown', (e) => {
      if (!state.redacting || e.target !== layer) return;
      start = frac(e); box = document.createElement('div'); box.className = 'redact-box'; layer.append(box);
      layer.setPointerCapture(e.pointerId);
    });
    layer.addEventListener('pointermove', (e) => {
      if (!start) return;
      const [x, y] = frac(e);
      Object.assign(box.style, { left: Math.min(x, start[0]) * 100 + '%', top: Math.min(y, start[1]) * 100 + '%', width: Math.abs(x - start[0]) * 100 + '%', height: Math.abs(y - start[1]) * 100 + '%' });
    });
    layer.addEventListener('pointerup', (e) => {
      if (!start) return;
      const [x, y] = frac(e);
      const r = { x: Math.min(x, start[0]), y: Math.min(y, start[1]), w: Math.abs(x - start[0]), h: Math.abs(y - start[1]) };
      start = null; box.remove();
      if (r.w < 0.005 || r.h < 0.003) return;
      const list = state.redactions.get(index) || [];
      list.push(r); state.redactions.set(index, list);
      drawRedactions(layer, index);
    });
  }
  drawRedactions(layer, index);
}
function drawRedactions(layer, index) {
  layer.innerHTML = '';
  (state.redactions.get(index) || []).forEach((r, k) => {
    const b = document.createElement('div');
    b.className = 'redact-box';
    Object.assign(b.style, { left: r.x * 100 + '%', top: r.y * 100 + '%', width: r.w * 100 + '%', height: r.h * 100 + '%' });
    const x = document.createElement('button'); x.textContent = '✕'; x.title = 'Remove box';
    x.onclick = (e) => { e.stopPropagation(); state.redactions.get(index).splice(k, 1); drawRedactions(layer, index); };
    b.append(x); layer.append(b);
  });
}

// ---------- save ----------
async function save() {
  if (!state.pdf) return;
  const btn = $('#btnSave');
  btn.disabled = true;
  try {
    if (state.mode !== ET.NONE) await setMode(ET.NONE); // commit any editor that is still open
    let bytes = await docBytes();
    let suffix = '';
    const redacted = hasMarks();
    if (redacted) {
      toast('Applying redactions…');
      bytes = await runOp('redact', { bytes, marks: redactionMarks() });
      suffix = '-redacted';
    }
    const working = bytes;
    if (state.protection) bytes = await runOp('protect', { bytes: bytes.slice(), ...state.protection });
    const name = baseName(state.name) + suffix + '.pdf';
    downloadBlob(bytes, name);
    state.dirty = false;
    await saveDraft(state.draftId, working, { name: state.name, edited: true }).catch(() => {});
    if (redacted) {
      exitRedact();
      await openBytes(working, name, { protection: state.protection });
      toast('Redacted copy saved. You are now viewing it; the marked content is gone from the file.', 'ok', 6000);
    } else toast('Saved ' + name + (state.protection?.userPassword ? ' (password protected)' : ''), 'ok');
  } catch (e) {
    console.error(e);
    toast('Save failed: ' + e.message, 'error', 6000);
  } finally { btn.disabled = false; }
}
$('#btnSave').onclick = save;

addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key === 's') { e.preventDefault(); save(); }
  if (mod && e.key === 'o') { e.preventDefault(); fileInput.click(); }
  if (mod && e.key === 'f' && state.pdf) { e.preventDefault(); $('#findInput').focus(); $('#findInput').select(); }
});
addEventListener('beforeunload', (e) => { if (state.dirty) { e.preventDefault(); } });

// ---------- entry points ----------
const params0 = new URLSearchParams(location.search);
/* global __SOURCE_URL__ */
if (__SOURCE_URL__) $('#srcLink').href = __SOURCE_URL__; else $('#srcLink').href = 'LICENSE.txt';
if (params0.get('draft')) {
  loadDraft(params0.get('draft')).then(({ bytes, meta }) => openBytes(bytes, meta.name, { draftId: meta.id, persist: false })).catch(() => { toast('That draft is no longer on this device.', 'error'); showRecent(); });
} else if (window.parent !== window) {
  // Opened inside a web page by the PDF-link takeover script. The script fetched the PDF
  // the browser was already showing and hands us the bytes; we never touch the network.
  addEventListener('message', (e) => {
    if (e.source !== window.parent || e.data?.type !== 'offlinepdf:file') return;
    openBytes(new Uint8Array(e.data.buffer), e.data.name || 'document.pdf');
  });
  window.parent.postMessage({ type: 'offlinepdf:ready' }, '*');
} else { showRecent(); }

// ---------- landing ----------
$('#ctaOpen').onclick = () => fileInput.click();
$$('.feature[data-act=open]').forEach((f) => f.addEventListener('click', () => fileInput.click()));
async function renderDefaultCta() {
  const on = await isDefaultViewer();
  const b = $('#ctaDefault');
  b.classList.toggle('is-default', on);
  b.innerHTML = icon(on ? 'check' : 'monitor-check') + (on ? 'Default PDF viewer' : 'Make default PDF viewer');
  $('#defaultNote').innerHTML = on ? `PDFs you open in ${BROWSER} now open here. <a href="options.html" target="_blank">Change in Settings</a>` : `Open every PDF link in Offline PDF Editor. ${BROWSER} will ask for permission to read the PDFs you open.`;
}
$('#ctaDefault').onclick = async () => {
  if (await isDefaultViewer()) return chrome.runtime.openOptionsPage();
  const ok = await setDefaultViewer(true);
  toast(ok ? `Done. PDFs you open in ${BROWSER} will now open in Offline PDF Editor.` : `${BROWSER} did not grant access, so nothing changed.`, ok ? 'ok' : 'error');
  renderDefaultCta();
};
if (window.parent === window) renderDefaultCta();


// =====================================================================
// In-editor tools: every change rewrites the open PDF and reloads it in place.
// =====================================================================
function busy(on, text = 'Working…') { $('#busy').hidden = !on; $('#busyText').textContent = text; }
/** The open document as bytes, including form fields and annotations. pdf.js only needs to
 *  re-save when its annotation storage holds changes; otherwise the loaded bytes are current. */
async function docBytes() {
  return new Uint8Array(state.pdf.annotationStorage.size > 0 ? await state.pdf.saveDocument() : await state.pdf.getData());
}
async function currentBytes() {
  if (state.mode !== ET.NONE) await setMode(ET.NONE); // commit any open annotation editor
  return state.dirty ? docBytes() : state.bytes.slice();
}
/** Apply fn(bytes) -> newBytes to the open document, keep an undo step, reload at the same spot. */
async function applyChange(label, fn, { keepMode = true } = {}) {
  if (!state.pdf) return;
  const mode = state.custom;
  busy(true, label + '…');
  try {
    const before = await currentBytes();
    const after = await fn(before.slice());
    if (!after) return;
    state.history.push({ label, bytes: before });
    if (state.history.length > 15) state.history.shift();
    const hist = state.history;
    const view = { scale: pdfViewer.currentScaleValue, page: pdfViewer.currentPageNumber, top: container.scrollTop, left: container.scrollLeft };
    await openBytes(after, state.name, { draftId: state.draftId, persist: false, keepView: view, dirty: true });
    state.history = hist;
    updateUndo();
    saveDraft(state.draftId, after, { name: state.name, edited: true }).catch(() => {});
    if (keepMode && mode) enterCustom(mode);
    return after;
  } catch (e) {
    console.error(e);
    toast(e.message || String(e), 'error', 6000);
  } finally { busy(false); }
}
function updateProtection() {
  const p = state.protection, el = $('#tpPwSummary');
  el.textContent = !p ? 'Off' : p.userPassword ? (p.inherited ? 'On · kept from the original file' : 'On · AES-256 when you save') : 'Usage restrictions only';
  el.closest('.tp-item').classList.toggle('on', !!p);
}
function updateUndo() {
  const last = state.history[state.history.length - 1];
  $('#tpUndo').disabled = !last;
  $('#tpUndo').title = last ? `Undo: ${last.label}` : 'Nothing to undo';
}
$('#tpUndo').onclick = async () => {
  const last = state.history.pop();
  if (!last) return;
  const hist = state.history, mode = state.custom;
  const view = { scale: pdfViewer.currentScaleValue, page: pdfViewer.currentPageNumber, top: container.scrollTop, left: container.scrollLeft };
  await openBytes(last.bytes, state.name, { draftId: state.draftId, persist: false, keepView: view, dirty: true });
  state.history = hist;
  updateUndo();
  if (mode) enterCustom(mode);
  toast('Undone: ' + last.label);
};
$('#btnTools').onclick = () => { $('#toolsPanel').hidden = !$('#toolsPanel').hidden; $('#btnTools').classList.toggle('on', !$('#toolsPanel').hidden); };
$('#tpClose').onclick = () => { $('#toolsPanel').hidden = true; $('#btnTools').classList.remove('on'); };
$$('.feature[data-act=open-tools]').forEach((f) => f.addEventListener('click', () => { state.openToolsAfterLoad = true; fileInput.click(); }));

const cur = () => pdfViewer.currentPageNumber - 1;
const allPages = () => [...Array(state.pdf.numPages).keys()].map((index) => ({ index }));
const zipFiles = (files) => zipSync(Object.fromEntries(files.map((f) => [f.name, [f.bytes, { level: /\.(png|jpe?g)$/i.test(f.name) ? 0 : 6 }]])));

const TOOLS = {
  rotL: () => applyChange('Rotate page', (b) => runOp('reorderPages', { bytes: b, order: allPages().map((p) => ({ ...p, rotate: p.index === cur() ? -90 : 0 })) })),
  rotR: () => applyChange('Rotate page', (b) => runOp('reorderPages', { bytes: b, order: allPages().map((p) => ({ ...p, rotate: p.index === cur() ? 90 : 0 })) })),
  rotAll: () => applyChange('Rotate all pages', (b) => runOp('reorderPages', { bytes: b, order: allPages().map((p) => ({ ...p, rotate: 90 })) })),
  delPage: () => {
    if (state.pdf.numPages < 2) return toast('A PDF needs at least one page.', 'error');
    const n = cur();
    return applyChange(`Delete page ${n + 1}`, (b) => runOp('reorderPages', { bytes: b, order: allPages().filter((p) => p.index !== n) }));
  },
  organize: () => openOrganize(),
  insert: () => {
    const inp = Object.assign(document.createElement('input'), { type: 'file', accept: '.pdf,application/pdf' });
    inp.onchange = async () => {
      const f = inp.files[0]; if (!f) return;
      const other = new Uint8Array(await f.arrayBuffer());
      let n = '?';
      try { const d = await loadPdf(other.slice()).promise; n = d.numPages; await d.loadingTask.destroy(); } catch {}
      const here = cur() + 1, total = state.pdf.numPages;
      const at = await toolDialog({
        id: 'insert', title: 'Insert a PDF', icon: 'file-plus', ok: 'Insert pages',
        intro: `“${f.name}” has ${n} page${n === 1 ? '' : 's'}. Where should they go?`,
        body: `<div class="td-options">
          ${opt('tdAt', '0', 'At the start', 'Before page 1')}
          ${opt('tdAt', String(here), `After page ${here}`, 'The page you are on', true)}
          ${opt('tdAt', String(total), 'At the end', `After page ${total}`)}
        </div>`,
        submit: (d) => +d.querySelector('[name=tdAt]:checked').value,
      });
      if (at !== null) applyChange(`Insert ${f.name}`, (b) => runOp('insertPdf', { bytes: b, other, at }));
    };
    inp.click();
  },
  extract: async () => {
    const n = state.pdf.numPages, sel = new Set([cur()]);
    const r = await toolDialog({
      id: 'extract', title: 'Extract pages', icon: 'file-output', wide: true, ok: 'Download PDF',
      intro: 'Pick pages by clicking them, or type page numbers. They are saved as a new PDF.',
      body: `<div class="td-pick"><input id="tdRanges" type="text" placeholder="Pages, e.g. 1-3, 5" autocomplete="off">
          <div class="td-chips"><button type="button" data-pick="all">All</button><button type="button" data-pick="none">None</button><button type="button" data-pick="odd">Odd</button><button type="button" data-pick="even">Even</button></div></div>
        <div class="td-thumbs" id="tdThumbs"></div>
        <label class="td-check"><input type="checkbox" id="tdRemove"> Also remove these pages from this PDF</label>`,
      setup: (d, api) => {
        const input = d.querySelector('#tdRanges'), rm = d.querySelector('#tdRemove');
        const sync = (fromInput) => {
          if (!fromInput) input.value = toRanges([...sel]);
          d.querySelectorAll('.td-thumb').forEach((t) => t.classList.toggle('sel', sel.has(+t.dataset.i)));
          api.summary(`${sel.size} of ${n} page${n === 1 ? '' : 's'} selected`);
          api.ready(sel.size > 0 && !(rm.checked && sel.size === n));
          if (rm.checked && sel.size === n) api.error('Keep at least one page in this PDF, or untick “Also remove”.');
        };
        input.addEventListener('input', () => {
          sel.clear();
          try { if (input.value.trim()) parseRanges(input.value, n).forEach((i) => sel.add(i)); } catch {}
          sync(true);
        });
        rm.addEventListener('change', () => sync(true));
        d.querySelector('.td-chips').onclick = (e) => {
          const k = e.target.closest('[data-pick]')?.dataset.pick; if (!k) return;
          sel.clear();
          for (let i = 0; i < n; i++) if (k === 'all' || (k === 'odd' && i % 2 === 0) || (k === 'even' && i % 2 === 1)) sel.add(i);
          sync();
        };
        let last = null;
        pageThumbs(d.querySelector('#tdThumbs'), (i, e) => {
          if (e.shiftKey && last !== null) { const [a, b] = [Math.min(last, i), Math.max(last, i)]; for (let k = a; k <= b; k++) sel.add(k); }
          else if (sel.has(i)) sel.delete(i); else sel.add(i);
          last = i; sync();
        }, () => sync());
        sync();
      },
      submit: (d) => ({ idx: [...sel].sort((a, b) => a - b), remove: d.querySelector('#tdRemove').checked }),
    });
    if (!r) return;
    try {
      busy(true, 'Extracting pages…');
      const [out] = await runOp('split', { bytes: await currentBytes(), groups: [r.idx] });
      downloadBlob(out, `${baseName(state.name)}-pages-${toRanges(r.idx).replace(/[ ,]+/g, '_')}.pdf`);
    } catch (e) { toast(e.message, 'error'); return; } finally { busy(false); }
    if (r.remove) { const drop = new Set(r.idx); applyChange(`Remove ${r.idx.length} page${r.idx.length > 1 ? 's' : ''}`, (b) => runOp('reorderPages', { bytes: b, order: allPages().filter((p) => !drop.has(p.index)) })); }
  },
  split: async () => {
    const n = state.pdf.numPages;
    const groupsFor = (d) => {
      const mode = d.querySelector('[name=tdMode]:checked').value, groups = [];
      if (mode === 'each') for (let i = 0; i < n; i++) groups.push([i]);
      else if (mode === 'every') {
        const k = Math.floor(+d.querySelector('#tdEvery').value);
        if (!(k >= 1)) throw new Error('Type how many pages each file should have.');
        for (let i = 0; i < n; i += k) groups.push([...Array(Math.min(k, n - i)).keys()].map((j) => i + j));
      } else {
        const parts = d.querySelector('#tdGroups').value.split(/[;,]/).map((x) => x.trim()).filter(Boolean);
        if (!parts.length) throw new Error('Type the page ranges, one file per range, e.g. 1-3, 4-8.');
        for (const p of parts) groups.push(parseRanges(p, n));
      }
      return groups;
    };
    const groups = await toolDialog({
      id: 'split', title: 'Split into several PDFs', icon: 'scissors', ok: 'Split and download',
      intro: `This PDF has ${n} page${n === 1 ? '' : 's'}. The parts download together as a ZIP.`,
      body: `<div class="td-options">
        ${opt('tdMode', 'each', 'One file per page', `${n} files`, true)}
        ${opt('tdMode', 'every', 'Every few pages', `<span class="td-inline">Every <input id="tdEvery" type="number" min="1" max="${n}" value="2"> pages</span>`)}
        ${opt('tdMode', 'ranges', 'By page ranges', '<input id="tdGroups" type="text" placeholder="e.g. 1-3, 4-6, 7" autocomplete="off">')}
      </div>`,
      setup: (d, api) => {
        const upd = () => { try { const g = groupsFor(d); api.summary(`Creates ${g.length} file${g.length === 1 ? '' : 's'}`); api.ready(g.length > 0); } catch { api.summary(''); api.ready(false); } };
        d.querySelectorAll('#tdEvery, #tdGroups').forEach((el) => el.addEventListener('focus', () => { el.closest('.td-opt').querySelector('input[type=radio]').checked = true; upd(); }));
        d.addEventListener('input', upd); d.addEventListener('change', upd); upd();
      },
      submit: groupsFor,
    });
    if (!groups) return;
    busy(true, 'Splitting…');
    try {
      const outs = await runOp('split', { bytes: await currentBytes(), groups });
      const b = baseName(state.name);
      if (outs.length === 1) downloadBlob(outs[0], `${b}-part001.pdf`);
      else downloadBlob(zipFiles(outs.map((bytes, i) => ({ name: `${b}-part${String(i + 1).padStart(3, '0')}.pdf`, bytes }))), `${b}-split.zip`, 'application/zip');
      toast(`Split into ${outs.length} files`, 'ok');
    } catch (e) { toast(e.message, 'error'); } finally { busy(false); }
  },
  edittext: () => toggleCustom('edittext'),
  images: () => toggleCustom('images'),
  redact: () => $('#btnRedact').click(),
  protect: async () => {
    const p = state.protection;
    const status = !p ? '' : `<div class="td-note">${icon('lock')}<span>${p.userPassword ? (p.inherited ? 'This file was opened with a password. It is kept when you save.' : 'A password is set. It is applied when you save or download.') : 'This file has usage restrictions. They are kept when you save.'}</span><button type="button" class="ghost" data-act="unprotect">${icon('lock-open')}Remove</button></div>`;
    const r = await toolDialog({
      id: 'protect', title: 'Password protection', icon: 'lock', ok: p ? 'Change password' : 'Set password',
      intro: 'The file is encrypted with AES-256 when you save. Nobody, including us, can open it without the password.',
      body: `${status}
        <label class="td-field"><span>Password</span><span class="td-pw"><input id="tdPw" type="password" autocomplete="new-password" autofocus><button type="button" class="ghost icon-only" data-act="show" title="Show password">${icon('eye')}</button></span></label>
        <div class="td-meter"><i></i><span class="muted small"></span></div>
        <label class="td-field"><span>Repeat password</span><input id="tdPw2" type="password" autocomplete="new-password"></label>
        <fieldset class="td-perms"><legend>When opened, also</legend>
          <label class="td-check"><input type="checkbox" id="tdNoCopy" ${p?.permissions?.copy === false ? 'checked' : ''}> Block copying text and images</label>
          <label class="td-check"><input type="checkbox" id="tdNoPrint" ${p?.permissions?.print === false ? 'checked' : ''}> Block printing</label>
        </fieldset>
        <p class="muted small">Write the password down. There is no way to recover it.</p>`,
      setup: (d, api) => {
        const a = d.querySelector('#tdPw'), b = d.querySelector('#tdPw2'), m = d.querySelector('.td-meter');
        d.querySelector('[data-act=show]').onclick = () => { const t = a.type === 'password' ? 'text' : 'password'; a.type = b.type = t; };
        d.querySelector('[data-act=unprotect]')?.addEventListener('click', () => { TOOLS.unprotect(); d.close(); });
        const upd = () => {
          const s = pwStrength(a.value);
          m.dataset.s = s.score; m.querySelector('span').textContent = a.value ? s.label : '';
          api.ready(!!a.value && a.value === b.value && !/[,=]/.test(a.value));
          api.summary(a.value && b.value && a.value !== b.value ? 'The passwords do not match' : /[,=]/.test(a.value) ? 'Commas and equals signs are not allowed' : '');
        };
        d.addEventListener('input', upd); upd();
      },
      submit: (d) => ({ pw: d.querySelector('#tdPw').value, copy: !d.querySelector('#tdNoCopy').checked, print: !d.querySelector('#tdNoPrint').checked }),
    });
    if (!r) return;
    state.protection = { userPassword: r.pw, permissions: { copy: r.copy, print: r.print } };
    state.dirty = true;
    updateProtection();
    toast('Password set. It is applied (AES-256) when you save or download.', 'ok', 5000);
  },
  unprotect: () => { state.protection = null; state.dirty = true; updateProtection(); toast('The password will be removed when you save.'); },
  clean: async () => {
    const before = (await currentBytes()).byteLength;
    const out = await applyChange('Clean up', (b) => runOp('clean', { bytes: b }));
    if (out) toast(`Cleaned up: unused objects, duplicate resources and unused font glyphs removed (${fmtBytes(before)} → ${fmtBytes(out.byteLength)}).`, 'ok', 6000);
  },
  metadata: async () => {
    let info = {};
    try { info = (await state.pdf.getMetadata()).info || {}; } catch {}
    const rows = [['Title', info.Title], ['Author', info.Author], ['Subject', info.Subject], ['Keywords', info.Keywords], ['Created with', info.Creator], ['Produced by', info.Producer], ['Created', pdfDate(info.CreationDate)], ['Modified', pdfDate(info.ModDate)]].filter(([, v]) => v && String(v).trim());
    const go = await toolDialog({
      id: 'metadata', title: 'Document properties', icon: 'tag', ok: 'Remove all properties',
      intro: 'Hidden details stored in the file. They travel with it when you share it.',
      body: rows.length
        ? `<table class="td-meta">${rows.map(([k, v]) => `<tr><th>${k}</th><td>${escapeHtml(String(v))}</td></tr>`).join('')}</table>`
        : '<p class="td-empty">No title, author or other properties are stored in this file. Removing still clears any hidden XMP metadata.</p>',
      submit: () => true,
    });
    if (go) applyChange('Remove metadata', async (b) => (await runOp('compress', { bytes: b, level: 'none', stripMetadata: true })).bytes);
  },
  compress: async () => {
    const before = (await currentBytes()).byteLength;
    const level = await toolDialog({
      id: 'compress', title: 'Compress', icon: 'minimize-2', ok: 'Compress',
      intro: `Current size: ${fmtBytes(before)}. Text and drawings stay sharp; only photos and scans are re-encoded.`,
      body: `<div class="td-options">
        ${opt('tdLevel', 'light', 'Light', 'Best quality. Small savings.')}
        ${opt('tdLevel', 'balanced', 'Balanced', 'Good for email and sharing. Recommended.', true)}
        ${opt('tdLevel', 'strong', 'Strong', 'Smallest file. Photos look softer.')}
      </div>`,
      submit: (d) => d.querySelector('[name=tdLevel]:checked').value,
    });
    if (!level) return;
    const out = await applyChange('Compress', async (b) => { const r = await runOp('compress', { bytes: b, level }); if (!r.improved) { toast('This file is already well optimised.'); return null; } return r.bytes; });
    if (out) toast(`Compressed: ${fmtBytes(before)} → ${fmtBytes(out.byteLength)}`, 'ok', 5000);
  },
  ocr: async () => {
    const o = await toolDialog({
      id: 'ocr', title: 'Make searchable (OCR)', icon: 'scan-text', ok: 'Recognise text',
      intro: 'Finds English text in scanned pages and adds an invisible, searchable text layer. The page looks the same.',
      body: `<h5>Pages</h5><div class="td-options">
          ${opt('tdOcrPages', 'missing', 'Only pages without text', 'Skips pages that already have text. Recommended.', true)}
          ${opt('tdOcrPages', 'all', 'All pages', 'Also re-reads pages that have some text.')}
        </div>
        <h5>Accuracy</h5><div class="td-options row">
          ${opt('tdOcrDpi', '200', 'Standard', 'Faster', true)}
          ${opt('tdOcrDpi', '300', 'High', 'Small print, slower')}
        </div>`,
      submit: (d) => ({ skip: d.querySelector('[name=tdOcrPages]:checked').value === 'missing', dpi: +d.querySelector('[name=tdOcrDpi]:checked').value }),
    });
    if (!o) return;
    let words = 0;
    await applyChange('OCR', async (b) => { const r = await ocrPdf(b, { skipPagesWithText: o.skip, dpi: o.dpi }, (f, l) => busy(true, 'OCR: ' + l)); words = r.words; if (!r.pagesProcessed) { toast('Every page already has text.'); return null; } return r.bytes; });
    if (words) toast(`Recognised ${words} words. The text is now searchable.`, 'ok');
  },
  extractImages: async () => {
    const bytes = await currentBytes();
    let imgs = [], urls = [];
    const sel = new Set();
    const picked = await toolDialog({
      id: 'extractImages', title: 'Extract images', icon: 'image-down', wide: true, ok: 'Download',
      intro: 'Every picture embedded in this PDF, at its original resolution. Untick the ones you do not need.',
      body: `<div class="td-pick"><div class="td-chips"><button type="button" data-pick="all">Select all</button><button type="button" data-pick="none">Select none</button></div>
          <label class="td-check"><input type="checkbox" id="tdSmall" checked> Hide small images (icons, lines)</label></div>
        <div class="td-images" id="tdImages"><div class="td-loading"><span class="spinner"></span><span>Looking for images…</span></div></div>`,
      setup: async (d, api) => {
        api.ready(false);
        const grid = d.querySelector('#tdImages'), small = d.querySelector('#tdSmall');
        const isSmall = (im) => im.width < 100 || im.height < 100;
        const visible = () => imgs.map((im, i) => i).filter((i) => !(small.checked && isSmall(imgs[i])));
        const sync = () => {
          const vis = new Set(visible());
          grid.querySelectorAll('.td-img').forEach((c) => { const i = +c.dataset.i; c.hidden = !vis.has(i); c.classList.toggle('sel', sel.has(i)); c.querySelector('input').checked = sel.has(i); });
          const chosen = [...sel].filter((i) => vis.has(i)), size = chosen.reduce((s, i) => s + imgs[i].bytes.byteLength, 0);
          api.summary(imgs.length ? `${chosen.length} of ${vis.size} selected · ${fmtBytes(size)}${vis.size < imgs.length ? ` · ${imgs.length - vis.size} small hidden` : ''}` : '');
          api.ready(chosen.length > 0, chosen.length > 1 ? `Download ${chosen.length} images (ZIP)` : chosen.length === 1 ? 'Download image' : 'Download');
        };
        try {
          imgs = await extractImages(bytes, {}, (f, l) => { const t = grid.querySelector('.td-loading span:last-child'); if (t) t.textContent = 'Looking for images… ' + l; });
        } catch (e) { api.error(e.message); return; }
        if (!d.open) return;
        if (!imgs.length) { grid.innerHTML = '<p class="td-empty">This PDF has no embedded images.</p>'; return; }
        imgs.forEach((im, i) => { if (!isSmall(im)) sel.add(i); });
        if (!sel.size) imgs.forEach((im, i) => sel.add(i)), small.checked = false;
        grid.innerHTML = imgs.map((im, i) => `<label class="td-img" data-i="${i}"><span class="tw"><img alt=""></span><input type="checkbox"><span class="cap"><b>Page ${im.page}</b><span>${im.width}×${im.height} · ${fmtBytes(im.bytes.byteLength)}</span></span></label>`).join('');
        grid.querySelectorAll('.td-img').forEach((c, i) => { const u = URL.createObjectURL(new Blob([imgs[i].bytes], { type: 'image/png' })); urls.push(u); c.querySelector('img').src = u; });
        grid.addEventListener('change', (e) => { const c = e.target.closest('.td-img'); if (!c) return; const i = +c.dataset.i; if (e.target.checked) sel.add(i); else sel.delete(i); sync(); });
        small.addEventListener('change', sync);
        d.querySelector('.td-chips').onclick = (e) => { const k = e.target.closest('[data-pick]')?.dataset.pick; if (!k) return; sel.clear(); if (k === 'all') visible().forEach((i) => sel.add(i)); sync(); };
        d.addEventListener('close', () => urls.forEach((u) => URL.revokeObjectURL(u)));
        sync();
      },
      submit: (d) => { const small = d.querySelector('#tdSmall').checked; return [...sel].sort((a, b) => a - b).filter((i) => !(small && (imgs[i].width < 100 || imgs[i].height < 100))).map((i) => imgs[i]); },
    });
    if (!picked?.length) return;
    const b = baseName(state.name);
    if (picked.length === 1) downloadBlob(picked[0].bytes, `${b}-${picked[0].name}`, 'image/png');
    else downloadBlob(zipFiles(picked), `${b}-images.zip`, 'application/zip');
    toast(`Saved ${picked.length} image${picked.length > 1 ? 's' : ''}`, 'ok');
  },
  toImages: async () => {
    const n = state.pdf.numPages;
    const pagesFor = (d) => {
      const w = d.querySelector('[name=tdWhich]:checked').value;
      if (w === 'all') return [...Array(n).keys()];
      if (w === 'cur') return [cur()];
      const v = d.querySelector('#tdImgRanges').value;
      if (!v.trim()) throw new Error('Type the pages, e.g. 1-3, 5.');
      return parseRanges(v, n);
    };
    const o = await toolDialog({
      id: 'toImages', title: 'Pages as images', icon: 'images', ok: 'Download',
      intro: 'Each page becomes one picture. Several pages download as a ZIP.',
      body: `<h5>Pages</h5><div class="td-options">
          ${opt('tdWhich', 'all', 'All pages', `${n} image${n === 1 ? '' : 's'}`, true)}
          ${opt('tdWhich', 'cur', 'Current page', `Page ${cur() + 1}`)}
          ${opt('tdWhich', 'range', 'Choose pages', '<input id="tdImgRanges" type="text" placeholder="e.g. 1-3, 5" autocomplete="off">')}
        </div>
        <h5>Format</h5><div class="td-options row">
          ${opt('tdFmt', 'image/png', 'PNG', 'Sharp text, larger', true)}
          ${opt('tdFmt', 'image/jpeg', 'JPEG', 'Smaller, for photos')}
        </div>
        <h5>Resolution</h5><div class="td-options row">
          ${opt('tdDpi', '72', 'Screen', '72 dpi')}
          ${opt('tdDpi', '150', 'Standard', '150 dpi', true)}
          ${opt('tdDpi', '300', 'Print', '300 dpi')}
        </div>`,
      setup: (d, api) => {
        const r = d.querySelector('#tdImgRanges');
        r.addEventListener('focus', () => { r.closest('.td-opt').querySelector('input[type=radio]').checked = true; upd(); });
        const upd = () => { try { const p = pagesFor(d); api.summary(`${p.length} image${p.length === 1 ? '' : 's'}`); api.ready(p.length > 0); } catch { api.summary(''); api.ready(false); } };
        d.addEventListener('input', upd); d.addEventListener('change', upd); upd();
      },
      submit: (d) => ({ pages: pagesFor(d), format: d.querySelector('[name=tdFmt]:checked').value, dpi: +d.querySelector('[name=tdDpi]:checked').value }),
    });
    if (!o) return;
    busy(true, 'Rendering pages…');
    try {
      const files = await pdfToImages(await currentBytes(), { dpi: o.dpi, format: o.format, pages: o.pages, baseName: baseName(state.name) }, (f, l) => busy(true, 'Rendering: ' + l));
      if (files.length === 1) downloadBlob(files[0].bytes, files[0].name, o.format);
      else downloadBlob(zipFiles(files), baseName(state.name) + '-pages.zip', 'application/zip');
    } catch (e) { toast(e.message, 'error'); } finally { busy(false); }
  },
};

Object.assign(TOOLS, pageTools({ state, cur, applyChange, runOp, opt, renderPage, toast, parseRanges, escapeHtml, baseName, toolDialog }));

// ---------- helpers for the tool dialogs ----------
/** A radio option card. `desc` may contain HTML (an inline input). */
function opt(name, value, label, desc, checked = false) {
  return `<label class="td-opt"><input type="radio" name="${name}" value="${value}" ${checked ? 'checked' : ''}><span><b>${label}</b><small>${desc}</small></span></label>`;
}
/** [0,1,2,4] -> "1-3, 5" */
function toRanges(idx) {
  const a = [...new Set(idx)].sort((x, y) => x - y), out = [];
  for (let i = 0; i < a.length; i++) {
    let j = i; while (j + 1 < a.length && a[j + 1] === a[j] + 1) j++;
    out.push(j > i ? `${a[i] + 1}-${a[j] + 1}` : `${a[i] + 1}`); i = j;
  }
  return out.join(', ');
}
/** Clickable page thumbnails, rendered lazily. */
function pageThumbs(grid, onPick, onReady) {
  const n = state.pdf.numPages;
  grid.innerHTML = [...Array(n).keys()].map((i) => `<button type="button" class="td-thumb" data-i="${i}"><span class="tw"></span><span class="n">${i + 1}</span><span class="tick">${icon('check')}</span></button>`).join('');
  grid.onclick = (e) => { const t = e.target.closest('.td-thumb'); if (t) onPick(+t.dataset.i, e); };
  onReady?.();
  const io = new IntersectionObserver((es) => es.forEach((en) => {
    if (!en.isIntersecting) return;
    io.unobserve(en.target);
    renderPage(state.pdf, +en.target.dataset.i + 1, 0.25).then(({ canvas }) => en.target.querySelector('.tw').append(canvas)).catch(() => {});
  }), { root: grid });
  grid.querySelectorAll('.td-thumb').forEach((t) => io.observe(t));
}
function pwStrength(pw) {
  let score = 0;
  if (pw.length >= 8) score++;
  if (pw.length >= 12) score++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score++;
  if (/\d/.test(pw) && /[^A-Za-z0-9]/.test(pw)) score++;
  if (pw.length < 6) score = 0;
  return { score, label: ['Too short to be safe', 'Weak', 'Fair', 'Good', 'Strong'][score] };
}
function pdfDate(v) {
  const m = /^D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?/.exec(v || '');
  if (!m) return v || '';
  const d = new Date(Date.UTC(+m[1], (+m[2] || 1) - 1, +m[3] || 1, +m[4] || 0, +m[5] || 0));
  return d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: m[4] ? 'short' : undefined });
}
$$('#toolsPanel [data-tool]').forEach((b) => b.addEventListener('click', () => { noteToolUsed(b.dataset.tool); TOOLS[b.dataset.tool](); }));

// ---------- organise dialog ----------
let org = [];
async function openOrganize() {
  const dlg = $('#orgDialog'), grid = $('#orgGrid');
  org = allPages().map((p) => ({ ...p, rotate: 0 }));
  const draw = () => {
    grid.innerHTML = '';
    org.forEach((p, i) => {
      const c = document.createElement('div');
      c.className = 'org-card'; c.draggable = true; c.dataset.i = i;
      c.innerHTML = `<div class="acts"><button data-a="l" title="Rotate left">${icon('rotate-ccw')}</button><button data-a="r" title="Rotate right">${icon('rotate-cw')}</button><button data-a="d" title="Delete">${icon('trash-2')}</button></div><div class="tw"></div><div class="n">Page ${p.index + 1}</div>`;
      grid.append(c);
      renderPage(state.pdf, p.index + 1, 0.3).then(({ canvas }) => { canvas.style.transform = `rotate(${p.rotate}deg)`; c.querySelector('.tw').append(canvas); });
    });
  };
  grid.onclick = (e) => {
    const c = e.target.closest('.org-card'), a = e.target.closest('[data-a]')?.dataset.a;
    if (!c || !a) return;
    const p = org[+c.dataset.i];
    if (a === 'd') { if (org.length > 1) org.splice(+c.dataset.i, 1); return draw(); }
    p.rotate = (p.rotate + (a === 'l' ? -90 : 90) + 360) % 360;
    c.querySelector('canvas').style.transform = `rotate(${p.rotate}deg)`;
  };
  let from = null;
  grid.ondragstart = (e) => { from = +e.target.closest('.org-card').dataset.i; e.target.classList.add('dragging'); };
  grid.ondragover = (e) => { e.preventDefault(); $$('.org-card.drop-before').forEach((x) => x.classList.remove('drop-before')); e.target.closest('.org-card')?.classList.add('drop-before'); };
  grid.ondrop = (e) => {
    e.preventDefault();
    const c = e.target.closest('.org-card');
    let to = c ? +c.dataset.i : org.length;
    const [m] = org.splice(from, 1);
    if (to > from) to--;
    org.splice(to, 0, m);
    draw();
  };
  draw();
  $('#orgCancel').onclick = () => dlg.close();
  $('#orgApply').onclick = () => { dlg.close(); const order = org.map(({ index, rotate }) => ({ index, rotate })); applyChange('Organise pages', (b) => runOp('reorderPages', { bytes: b, order })); };
  dlg.showModal();
}

// ---------- custom edit modes: edit existing text, move/delete images ----------
function toggleCustom(mode) { if (state.custom === mode) exitCustom(); else enterCustom(mode); }
async function enterCustom(mode) {
  if (!state.pdf) return;
  if (state.redacting) exitRedact();
  if (state.mode !== ET.NONE) await setMode(ET.NONE);
  exitCustom();
  state.custom = mode;
  document.body.classList.add('mode-' + mode);
  $$('[data-custom]').forEach((b) => b.classList.toggle('active', b.dataset.custom === mode));
  $$('#toolsPanel [data-tool=edittext], #toolsPanel [data-tool=images]').forEach((b) => b.classList.toggle('on', b.dataset.tool === mode));
  editButtons.forEach((b) => b.classList.remove('active'));
  $('#modeText').innerHTML = mode === 'edittext'
    ? '<b>Edit text.</b> Click a line of text and type. Press Enter to apply, Esc to cancel. The original text is removed from the file; your text reuses the document’s own font when it has the letters.'
    : '<b>Images.</b> Drag an image to move it. Select one and press Delete or the red button to remove it from the file.';
  $('#modeBar').hidden = false;
  pdfViewer._pages.forEach((pv, i) => { if (pv.div.querySelector('canvas')) buildLayer(pv, i); });
}
function exitCustom() {
  if (!state.custom) return;
  document.body.classList.remove('mode-' + state.custom);
  state.custom = null;
  $$('[data-custom]').forEach((b) => b.classList.remove('active'));
  $$('#toolsPanel .on').forEach((b) => b.classList.remove('on'));
  $('#modeBar').hidden = true;
  $$('.ce-layer').forEach((l) => l.remove());
  if (state.mode === ET.NONE) editButtons[0].classList.add('active');
}
$('#modeDone').onclick = exitCustom;
$$('[data-custom]').forEach((b) => b.addEventListener('click', () => toggleCustom(b.dataset.custom)));
eventBus.on('pagerendered', ({ pageNumber, source }) => { if (state.custom) buildLayer(source, pageNumber - 1); });

async function buildLayer(pv, index) {
  const mode = state.custom;
  let layer = pv.div.querySelector(':scope > .ce-layer');
  if (layer && layer.dataset.mode === mode && layer.dataset.scale === String(pv.viewport.scale) && layer.dataset.rot === String(pv.viewport.rotation)) return;
  layer?.remove();
  layer = document.createElement('div');
  layer.className = 'ce-layer';
  Object.assign(layer.dataset, { mode, scale: pv.viewport.scale, rot: pv.viewport.rotation });
  pv.div.append(layer);
  const vp = pv.viewport;
  const rect = (pts) => { const v = pts.map(([x, y]) => vp.convertToViewportPoint(x, y)); const xs = v.map((p) => p[0]), ys = v.map((p) => p[1]); return { left: Math.min(...xs), top: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) }; };
  const place = (el, r) => Object.assign(el.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });

  if (mode === 'edittext') {
    if (!state.textCache.has(index)) state.textCache.set(index, (await (await state.pdf.getPage(index + 1)).getTextContent()).items);
    for (const it of state.textCache.get(index)) {
      if (!it.str?.trim()) continue;
      const t = it.transform, len = Math.hypot(t[0], t[1]);
      if (!len) continue;
      const ux = t[0] / len, uy = t[1] / len;
      const h = it.height || Math.hypot(t[2], t[3]);
      const box = document.createElement('div');
      box.className = 'ce-text';
      box.dataset.text = it.str;
      box.title = 'Click to edit this text';
      const r = rect([[t[4], t[5] - h * 0.22], [t[4] + ux * it.width, t[5] + uy * it.width - h * 0.22], [t[4] - uy * h, t[5] + ux * h]]);
      place(box, r);
      box.addEventListener('click', () => startTextEdit(box, it, index, { x: t[4], y: t[5], ux, uy, width: it.width, height: h }, r));
      layer.append(box);
    }
  } else if (mode === 'images') {
    let list = [];
    try { list = await runOp('listImages', { bytes: state.bytes, pageIndex: index }); } catch (e) { console.warn(e); }
    for (const im of list) {
      const box = document.createElement('div');
      box.className = 'ce-img';
      box.tabIndex = 0;
      box.title = 'Drag to move. Select and press Delete to remove.';
      place(box, rect(im.corners));
      box.innerHTML = `<button class="ce-del" title="Delete image">${icon('trash-2')}</button>`;
      const del = () => applyChange('Delete image', (b) => runOp('editImage', { bytes: b, pageIndex: index, id: im.id, action: 'delete' }));
      box.querySelector('.ce-del').addEventListener('pointerdown', (e) => e.stopPropagation());
      box.querySelector('.ce-del').addEventListener('click', (e) => { e.stopPropagation(); del(); });
      box.addEventListener('keydown', (e) => { if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); del(); } });
      let start = null, origin = null;
      box.addEventListener('pointerdown', (e) => {
        $$('.ce-img.sel').forEach((x) => x !== box && x.classList.remove('sel'));
        box.classList.add('sel'); box.focus();
        start = [e.clientX, e.clientY]; origin = [box.offsetLeft, box.offsetTop];
        box.setPointerCapture(e.pointerId);
      });
      box.addEventListener('pointermove', (e) => { if (!start) return; box.style.left = origin[0] + e.clientX - start[0] + 'px'; box.style.top = origin[1] + e.clientY - start[1] + 'px'; });
      box.addEventListener('pointerup', (e) => {
        if (!start) return;
        const ddx = e.clientX - start[0], ddy = e.clientY - start[1];
        start = null;
        if (Math.hypot(ddx, ddy) < 3) return;
        const [ax, ay] = vp.convertToPdfPoint(origin[0], origin[1]);
        const [bx, by] = vp.convertToPdfPoint(origin[0] + ddx, origin[1] + ddy);
        applyChange('Move image', (b) => runOp('editImage', { bytes: b, pageIndex: index, id: im.id, action: 'move', dx: bx - ax, dy: by - ay }));
      });
      layer.append(box);
    }
    if (!list.length) layer.title = 'No movable images on this page';
  }
}

function startTextEdit(box, item, pageIndex, target, r) {
  if (box.classList.contains('editing')) return;
  $$('.ce-text.editing').forEach((x) => x.blur());
  box.classList.add('editing');
  box.contentEditable = 'plaintext-only';
  box.textContent = item.str;
  box.style.fontSize = Math.max(8, r.height * 0.78) + 'px';
  box.style.fontFamily = /serif/i.test(item.fontName) && !/sans/i.test(item.fontName) ? 'Times New Roman, serif' : 'Helvetica, Arial, sans-serif';
  box.style.width = 'auto';
  box.focus();
  const sel = getSelection(); sel.selectAllChildren(box);
  let done = false;
  const finish = (commit) => {
    if (done) return; done = true;
    const text = box.textContent;
    box.contentEditable = 'false';
    box.classList.remove('editing');
    box.textContent = '';
    box.style.width = r.width + 'px';
    if (commit && text !== item.str) applyChange('Edit text', (b) => runOp('editText', { bytes: b, pageIndex, target, text }));
  };
  box.onkeydown = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    e.stopPropagation();
  };
  box.onblur = () => finish(true);
}
