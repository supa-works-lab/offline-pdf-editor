import { pdfjsLib, loadPdf, renderPage } from '../lib/pdfjs.js';
import { EventBus, PDFViewer, PDFLinkService, PDFFindController } from 'pdfjs-dist/web/pdf_viewer.mjs';
import { $, $$, toast, downloadBlob, baseName, dropZone, fmtBytes } from '../lib/ui.js';
import { mountNetLog, escapeHtml } from '../lib/netlog.js';
import { saveDraft, loadDraft, listDrafts, deleteDraft, newId } from '../lib/drafts.js';
import { isPro, mountRenewButton, openRenewPage, markPlan } from '../lib/license.js';
import { applyIcons, icon } from '../lib/icons.js';
import { isDefaultViewer, setDefaultViewer } from '../lib/takeover.js';
import { applyRedactions } from '../lib/raster.js';

const { AnnotationEditorType: ET, AnnotationEditorParamsType: EP } = pdfjsLib;
applyIcons();
markPlan();
mountNetLog($('#netlog'));
mountRenewButton($('#renewBtn'));
chrome.storage.onChanged.addListener((c) => { if (c.licenseKey?.newValue && c.licenseKey.oldValue) toast('Licence renewed. Thank you!', 'ok'); });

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

const state = { pdf: null, name: 'document.pdf', draftId: null, dirty: false, redactions: new Map(), mode: ET.NONE };

// ---------- open ----------
async function openBytes(bytes, name = 'document.pdf', { draftId = null, persist = true } = {}) {
  try {
    if (state.pdf) { const old = state.pdf; state.pdf = null; pdfViewer.setDocument(null); linkService.setDocument(null); await old.loadingTask.destroy().catch(() => {}); }
    // pdf.js transfers the buffer to its worker, so keep our own copy for drafts
    const copy = bytes.slice();
    let pdf;
    try {
      pdf = await loadPdf(bytes).promise;
    } catch (e) {
      if (e?.name === 'PasswordException') {
        const pw = prompt('This PDF is password protected. Enter the password to open it on this device:');
        if (pw == null) return;
        pdf = await loadPdf(copy.slice(), { password: pw }).promise;
      } else throw e;
    }
    state.pdf = pdf; state.name = name; state.redactions.clear(); state.dirty = false;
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
    if (fieldObjects && Object.keys(fieldObjects).length) toast('This PDF has form fields. Click a field to fill it in.');
    state.draftId = draftId || newId();
    if (persist) saveDraft(state.draftId, copy, { name }).then(pruneDrafts).catch(() => {});
  } catch (e) {
    console.error(e);
    toast('Could not open this file: ' + (e.message || e), 'error', 6000);
  }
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
    try { await saveDraft(state.draftId, await state.pdf.saveDocument(), { name: state.name, edited: true }); } catch {}
  }, 4000);
}
async function pruneDrafts() {
  const list = await listDrafts();
  for (const d of list.slice(20)) await deleteDraft(d.id);
}
async function showRecent() {
  const list = await listDrafts().catch(() => []);
  const box = $('#recent');
  if (!list.length) { box.innerHTML = ''; return; }
  box.innerHTML = '<h4>Recent on this device</h4><div class="list">' + list.slice(0, 6).map((d) => `<div class="item" data-id="${d.id}"><span class="doc-ic">${icon(d.edited ? 'file-pen' : 'file-text')}</span><span class="meta"><div class="name">${escapeHtml(d.name)}</div><div class="sub">${d.edited ? 'Edited · ' : ''}${fmtBytes(d.size)} · ${new Date(d.savedAt).toLocaleDateString()}</div></span><button title="Forget this file">${icon('x')}</button></div>`).join('') + '</div>';
  $$('.item', box).forEach((el) => el.addEventListener('click', async (e) => {
    if (e.target.closest('button')) { e.stopPropagation(); await deleteDraft(el.dataset.id); return showRecent(); }
    const { bytes, meta } = await loadDraft(el.dataset.id);
    openBytes(bytes, meta.name, { draftId: meta.id, persist: false });
  }));
}

// ---------- navigation, zoom, search ----------
eventBus.on('pagesinit', () => { pdfViewer.currentScaleValue = innerWidth < 900 ? 'page-width' : 'auto'; });
eventBus.on('pagechanging', ({ pageNumber }) => {
  $('#pageNum').value = pageNumber;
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
  if (!(await isPro())) return proDialog('True redaction');
  if (state.redacting) return exitRedact();
  await setMode(ET.NONE);
  state.redacting = true;
  document.body.classList.add('redacting');
  $('#btnRedact').classList.add('active');
  $('#redactBar').hidden = false;
  pdfViewer._pages.forEach((pv, i) => attachRedactLayer(pv.div, i));
};
function exitRedact() {
  state.redacting = false;
  document.body.classList.remove('redacting');
  $('#btnRedact').classList.remove('active');
  $('#redactBar').hidden = true;
}
$('#redactDone').onclick = exitRedact;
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

function proDialog(feature) {
  const d = document.createElement('dialog');
  d.innerHTML = `<h3>${feature} is a Pro feature</h3><p>Your licence key is checked on this device; nothing is sent anywhere.</p><form method="dialog" style="display:flex;gap:8px;justify-content:flex-end"><button>Not now</button><a href="options.html#licence" target="_blank"><button type="button">Enter key</button></a><button type="button" class="primary" data-renew>Get Pro</button></form>`;
  d.querySelector('[data-renew]').onclick = () => { openRenewPage('upgrade'); d.close(); };
  document.body.append(d); d.addEventListener('close', () => d.remove()); d.showModal();
}

// ---------- save ----------
async function save() {
  if (!state.pdf) return;
  const btn = $('#btnSave');
  btn.disabled = true;
  try {
    if (state.mode !== ET.NONE) await setMode(ET.NONE); // commit any editor that is still open
    let bytes = await state.pdf.saveDocument();
    let suffix = '';
    const redacted = [...state.redactions.values()].some((r) => r.length);
    if (redacted) {
      toast('Applying redactions…');
      bytes = await applyRedactions(bytes, state.redactions);
      suffix = '-redacted';
    }
    const name = baseName(state.name) + suffix + '.pdf';
    downloadBlob(bytes, name);
    state.dirty = false;
    await saveDraft(state.draftId, bytes, { name: state.name, edited: true }).catch(() => {});
    if (redacted) {
      exitRedact();
      await openBytes(bytes, name);
      toast('Redacted copy saved. You are now viewing it; the marked content is gone from the file.', 'ok', 6000);
    } else toast('Saved ' + name, 'ok');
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
} else showRecent();

// ---------- landing ----------
$('#ctaOpen').onclick = () => fileInput.click();
$$('.feature[data-act=open]').forEach((f) => f.addEventListener('click', () => fileInput.click()));
async function renderDefaultCta() {
  const on = await isDefaultViewer();
  const b = $('#ctaDefault');
  b.classList.toggle('is-default', on);
  b.innerHTML = icon(on ? 'check' : 'monitor-check') + (on ? 'Default PDF viewer' : 'Make default PDF viewer');
  $('#defaultNote').innerHTML = on ? 'PDFs you open in Chrome now open here. <a href="options.html" target="_blank">Change in Settings</a>' : 'Open every PDF link in Offline PDF Editor. Chrome will ask for permission to read the PDFs you open.';
}
$('#ctaDefault').onclick = async () => {
  if (await isDefaultViewer()) return chrome.runtime.openOptionsPage();
  const ok = await setDefaultViewer(true);
  toast(ok ? 'Done. PDFs you open in Chrome will now open in Offline PDF Editor.' : 'Chrome did not grant access, so nothing changed.', ok ? 'ok' : 'error');
  renderDefaultCta();
};
if (window.parent === window) renderDefaultCta();
