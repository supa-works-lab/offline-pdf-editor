// Compare two PDFs: a word-level diff of the text shown side by side with highlights and a list
// of changes, plus a visual overlay that shows pixel differences page by page. Both files stay
// in this tab: text comes from pdf.js, the diff runs here, nothing is uploaded.
import { loadPdf, renderPage } from '../lib/pdfjs.js';
import { diffDocs, wordsFromTextContent } from '../lib/textdiff.js';
import { icon } from '../lib/icons.js';

export function mountCompare({ $, dropZone, toast, readFile, isPdf, escapeHtml, progress }) {
  const S = { a: null, b: null, res: null, cur: -1, mode: 'text', ovA: 0, ovB: 0, io: null };
  const prog = progress($('#cvProg'));
  const root = $('section[data-tool=compare]');
  const q = (s) => root.querySelector(s);

  for (const side of ['a', 'b']) {
    dropZone(q(`#cv${side.toUpperCase()}Drop`), { multiple: false, onFiles: ([f]) => setFile(side, f) });
  }
  q('#cvSwap').onclick = () => { [S.a, S.b] = [S.b, S.a]; showSlots(); run(); };
  q('#cvReset').onclick = () => { for (const k of ['a', 'b']) { S[k]?.pdf.loadingTask.destroy(); S[k] = null; } S.res = null; showSlots(); q('#cvView').hidden = true; };
  q('#cvPrev').onclick = () => go(S.cur - 1);
  q('#cvNext').onclick = () => go(S.cur + 1);
  root.querySelectorAll('[name=cvMode]').forEach((r) => (r.onchange = () => setMode(r.value)));
  q('#cvOvPrev').onclick = () => { S.ovA = Math.max(0, S.ovA - 1); S.ovB = Math.max(0, S.ovB - 1); overlay(); };
  q('#cvOvNext').onclick = () => { S.ovA = Math.min(S.a.pdf.numPages - 1, S.ovA + 1); S.ovB = Math.min(S.b.pdf.numPages - 1, S.ovB + 1); overlay(); };
  q('#cvOvA').onchange = (e) => { S.ovA = +e.target.value; overlay(); };
  q('#cvOvB').onchange = (e) => { S.ovB = +e.target.value; overlay(); };
  addEventListener('keydown', (e) => {
    if (root.hidden || q('#cvView').hidden || S.mode !== 'text' || e.target.closest('input, select, textarea')) return;
    if (e.key === 'n' || e.key === 'ArrowDown' && e.altKey) { e.preventDefault(); go(S.cur + 1); }
    if (e.key === 'p' || e.key === 'ArrowUp' && e.altKey) { e.preventDefault(); go(S.cur - 1); }
  });

  async function setFile(side, f) {
    if (!isPdf(f)) return toast('Choose a PDF file.', 'error');
    try {
      const bytes = await readFile(f);
      const pdf = await loadPdf(bytes.slice()).promise;
      S[side]?.pdf.loadingTask.destroy();
      S[side] = { name: f.name, bytes, pdf, pages: null };
    } catch (e) { return toast(`Could not read ${f.name}: ${e.message}`, 'error'); }
    showSlots();
    if (S.a && S.b) run();
  }
  function showSlots() {
    for (const side of ['a', 'b']) {
      const z = q(`#cv${side.toUpperCase()}Drop`), f = S[side];
      z.classList.toggle('has-file', !!f);
      z.querySelector('.cv-file').innerHTML = f ? `${icon('file-text')}<b>${escapeHtml(f.name)}</b><span class="muted">${f.pdf.numPages} page${f.pdf.numPages === 1 ? '' : 's'} · click to replace</span>` : '';
    }
  }

  async function words(doc, label) {
    if (doc.pages) return doc.pages;
    const out = [];
    for (let i = 1; i <= doc.pdf.numPages; i++) {
      const page = await doc.pdf.getPage(i);
      const vp = page.getViewport({ scale: 1 });
      out.push(wordsFromTextContent(await page.getTextContent(), vp, i - 1));
      if (i % 5 === 0) prog.set(i / doc.pdf.numPages, `Reading ${label}: page ${i} of ${doc.pdf.numPages}`);
    }
    return (doc.pages = out);
  }

  async function run() {
    try {
      // fresh word objects each run (diffDocs marks them)
      S.a.pages = S.b.pages = null;
      const A = await words(S.a, 'original'), B = await words(S.b, 'changed version');
      prog.set(1, 'Comparing…');
      await new Promise((r) => setTimeout(r));
      S.res = diffDocs(A, B);
    } catch (e) { console.error(e); toast(e.message || String(e), 'error', 6000); return; } finally { prog.done(); }
    q('#cvView').hidden = false;
    S.cur = -1;
    const noText = !S.a.pages.some((p) => p.length) && !S.b.pages.some((p) => p.length);
    const { changes, stats } = S.res;
    q('#cvSummary').innerHTML = noText ? 'No text found in these PDFs. Scans? Use <b>Visual overlay</b>, or run OCR first.'
      : changes.length ? `<b>${changes.length} change${changes.length === 1 ? '' : 's'}</b> · <span class="cv-add">${stats.added} word${stats.added === 1 ? '' : 's'} added</span> · <span class="cv-del">${stats.removed} removed</span>`
      : '<b>No text differences.</b> Check <b>Visual overlay</b> for changes in images or layout.';
    // overlay page pickers
    const opts = (n) => [...Array(n).keys()].map((i) => `<option value="${i}">Page ${i + 1}</option>`).join('');
    q('#cvOvA').innerHTML = opts(S.a.pdf.numPages); q('#cvOvB').innerHTML = opts(S.b.pdf.numPages);
    S.ovA = S.ovB = 0;
    renderList();
    renderPanes();
    setMode(noText ? 'visual' : 'text');
    root.querySelector(`[name=cvMode][value=${noText ? 'visual' : 'text'}]`).checked = true;
  }

  function setMode(m) {
    S.mode = m;
    q('#cvText').hidden = m !== 'text';
    q('#cvVisual').hidden = m !== 'visual';
    q('#cvNav').hidden = m !== 'text';
    if (m === 'visual') overlay();
  }

  // ---------------------------------------------------------------- change list
  function renderList() {
    const list = q('#cvList'), { changes } = S.res;
    const snip = (ws, cls) => (ws.length ? `<span class="${cls}">${escapeHtml(ws.map((w) => w.text).join(' ').slice(0, 160))}</span>` : '');
    list.innerHTML = changes.length ? changes.map((c) => {
      const pa = c.removed[0]?.page, pb = c.added[0]?.page;
      const where = [pa != null ? `p. ${pa + 1}` : null, pb != null ? `p. ${pb + 1}` : null].filter(Boolean).join(' → ');
      const kind = !c.removed.length ? 'Added' : !c.added.length ? 'Removed' : 'Changed';
      return `<button type="button" class="cv-item" data-i="${c.id}"><span class="cv-meta"><b>${kind}</b><span>${where}</span></span>${snip(c.removed, 'cv-del')}${snip(c.added, 'cv-add')}</button>`;
    }).join('') : '<p class="muted cv-empty">Nothing to list.</p>';
    list.onclick = (e) => { const b = e.target.closest('.cv-item'); if (b) go(+b.dataset.i); };
    updateNav();
  }
  function updateNav() {
    const n = S.res.changes.length;
    q('#cvPos').textContent = n ? (S.cur >= 0 ? `${S.cur + 1} of ${n}` : `${n} change${n === 1 ? '' : 's'}`) : '';
    q('#cvPrev').disabled = !n || S.cur <= 0;
    q('#cvNext').disabled = !n || S.cur >= n - 1;
  }

  // ---------------------------------------------------------------- side-by-side panes
  function renderPanes() {
    S.io?.disconnect();
    S.io = new IntersectionObserver((es) => es.forEach((en) => {
      if (!en.isIntersecting || en.target.dataset.drawn) return;
      en.target.dataset.drawn = 1;
      const { side, i } = en.target.dataset, doc = S[side];
      const w = en.target.clientWidth * devicePixelRatio;
      doc.pdf.getPage(+i + 1).then((p) => renderPage(doc.pdf, +i + 1, w / p.getViewport({ scale: 1 }).width)).then(({ canvas }) => { en.target.prepend(canvas); }).catch(() => {});
    }), { rootMargin: '600px' });
    for (const side of ['a', 'b']) {
      const pane = q(`#cvPane${side.toUpperCase()}`), doc = S[side];
      pane.innerHTML = `<div class="cv-pane-title">${side === 'a' ? 'Original' : 'Changed'} · ${escapeHtml(doc.name)}</div>`;
      doc.pages.forEach((ws, i) => {
        const el = document.createElement('div');
        el.className = 'cv-page'; el.dataset.side = side; el.dataset.i = i;
        doc.pdf.getPage(i + 1).then((p) => { const vp = p.getViewport({ scale: 1 }); el.style.aspectRatio = `${vp.width} / ${vp.height}`; });
        el.innerHTML = marks(ws).join('') + `<span class="cv-pno">${i + 1}</span>`;
        pane.append(el);
        S.io.observe(el);
      });
    }
    // scroll together
    let lock = false;
    const sync = (from, to) => from.addEventListener('scroll', () => {
      if (lock || !q('#cvLink').checked) return;
      lock = true;
      const pos = pagePos(from);
      setPagePos(to, pos);
      requestAnimationFrame(() => (lock = false));
    });
    const pa = q('#cvPaneA'), pb = q('#cvPaneB');
    if (!pa.dataset.synced) { sync(pa, pb); sync(pb, pa); pa.dataset.synced = 1; }
  }
  /** One highlight per run of changed words on the same line. */
  function marks(ws) {
    const out = [];
    let run = null;
    const flush = () => { if (run) out.push(`<i class="cv-mark ${run.kind}" data-c="${run.c}" style="left:${run.x0 * 100}%;top:${run.y0 * 100}%;width:${(run.x1 - run.x0) * 100}%;height:${(run.y1 - run.y0) * 100}%"></i>`); run = null; };
    for (const w of ws) {
      if (w.change == null) { flush(); continue; }
      const [x, y, bw, bh] = w.box;
      if (run && run.c === w.change && run.line === w.line && x >= run.x1 - 0.002) { run.x1 = Math.max(run.x1, x + bw); run.y0 = Math.min(run.y0, y); run.y1 = Math.max(run.y1, y + bh); continue; }
      flush();
      run = { c: w.change, kind: w.kind, line: w.line, x0: x, y0: y, x1: x + bw, y1: y + bh };
    }
    flush();
    return out;
  }
  const pagePos = (pane) => {
    const pages = [...pane.querySelectorAll('.cv-page')], top = pane.scrollTop;
    for (const p of pages) if (p.offsetTop + p.offsetHeight > top) return +p.dataset.i + Math.max(0, (top - p.offsetTop) / p.offsetHeight);
    return 0;
  };
  const setPagePos = (pane, pos) => {
    const pages = pane.querySelectorAll('.cv-page'), p = pages[Math.min(pages.length - 1, Math.floor(pos))];
    if (p) pane.scrollTop = p.offsetTop + (pos - Math.floor(pos)) * p.offsetHeight;
  };

  function go(i) {
    const n = S.res?.changes.length || 0;
    if (!n) return;
    S.cur = Math.max(0, Math.min(n - 1, i));
    root.querySelectorAll('.cv-mark.cur, .cv-item.cur').forEach((el) => el.classList.remove('cur'));
    root.querySelectorAll(`.cv-mark[data-c="${S.cur}"], .cv-item[data-i="${S.cur}"]`).forEach((el) => el.classList.add('cur'));
    const item = q(`.cv-item[data-i="${S.cur}"]`), list = q('#cvList');
    // scroll only the list itself (scrollIntoView would also scroll the page under the sticky toolbar)
    if (item && (item.offsetTop < list.scrollTop || item.offsetTop + item.offsetHeight > list.scrollTop + list.clientHeight)) list.scrollTop = item.offsetTop - list.clientHeight / 3;
    const c = S.res.changes[S.cur];
    // scroll each pane to its side of the change; a side without words follows the other side's page
    const link = q('#cvLink'), was = link.checked;
    link.checked = false;
    for (const [side, ws, other] of [['A', c.removed, c.added], ['B', c.added, c.removed]]) {
      const pane = q(`#cvPane${side}`), mark = pane.querySelector(`.cv-mark[data-c="${S.cur}"]`);
      if (mark) pane.scrollTop = mark.closest('.cv-page').offsetTop + mark.offsetTop - pane.clientHeight / 3;
      else if (other[0]) setPagePos(pane, other[0].page + other[0].box[1]);
    }
    setTimeout(() => (link.checked = was), 50);
    updateNav();
  }

  // ---------------------------------------------------------------- visual overlay
  let ovSeq = 0;
  async function overlay() {
    const seq = ++ovSeq;
    q('#cvOvA').value = S.ovA; q('#cvOvB').value = S.ovB;
    q('#cvOvPrev').disabled = S.ovA === 0 && S.ovB === 0;
    q('#cvOvNext').disabled = S.ovA >= S.a.pdf.numPages - 1 && S.ovB >= S.b.pdf.numPages - 1;
    const box = q('#cvOvCanvas'), info = q('#cvOvInfo');
    info.textContent = 'Rendering…';
    const target = Math.min(1600, Math.max(600, box.parentElement.clientWidth * devicePixelRatio));
    const pa = await S.a.pdf.getPage(S.ovA + 1), pb = await S.b.pdf.getPage(S.ovB + 1);
    const va = pa.getViewport({ scale: 1 }), vb = pb.getViewport({ scale: 1 });
    const sa = target / va.width, sb = target / vb.width;
    const [{ canvas: ca }, { canvas: cb }] = await Promise.all([renderPage(S.a.pdf, S.ovA + 1, sa), renderPage(S.b.pdf, S.ovB + 1, sb)]);
    if (seq !== ovSeq) return;
    const w = Math.min(ca.width, cb.width), h = Math.max(ca.height, cb.height);
    const grab = (c) => { const t = document.createElement('canvas'); t.width = w; t.height = h; const g = t.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(c, 0, 0); return g.getImageData(0, 0, w, h).data; };
    const A = grab(ca), B = grab(cb);
    box.width = w; box.height = h;
    const g = box.getContext('2d'), img = g.createImageData(w, h), o = img.data;
    let diff = 0;
    for (let i = 0; i < o.length; i += 4) {
      const la = 0.299 * A[i] + 0.587 * A[i + 1] + 0.114 * A[i + 2], lb = 0.299 * B[i] + 0.587 * B[i + 1] + 0.114 * B[i + 2];
      const d = Math.abs(A[i] - B[i]) + Math.abs(A[i + 1] - B[i + 1]) + Math.abs(A[i + 2] - B[i + 2]);
      if (d < 60) { const v = 255 - (255 - Math.min(la, lb)) * 0.3; o[i] = o[i + 1] = o[i + 2] = v; }
      else if (la < lb) { o[i] = 224; o[i + 1] = 62; o[i + 2] = 62; diff++; } // only in the original: removed
      else { o[i] = 38; o[i + 1] = 150; o[i + 2] = 100; diff++; } // only in the changed version: added
      o[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    const pct = (diff / (w * h)) * 100;
    const sizeNote = Math.abs(va.width - vb.width) > 1 || Math.abs(va.height - vb.height) > 1 ? ' The two pages have different sizes; the changed page is scaled to the same width.' : '';
    info.textContent = (diff ? `${pct < 0.1 ? '< 0.1' : pct.toFixed(1)}% of the page differs.` : 'No visual differences on this page.') + sizeNote;
  }
}
