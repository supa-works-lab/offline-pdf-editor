// Viewer tools that change every page: watermark, page numbers, header & footer (with Bates
// numbers), crop, resize, flatten and repair. Each opens a tool dialog with a live preview of
// the current page, then runs in the PDF worker through applyChange (so Undo works).
import { placeText, expandTemplate, stampVars } from '../lib/stamplayout.js';

const COLORS = { gray: [0.47, 0.47, 0.45], red: [0.88, 0.24, 0.24], black: [0.13, 0.13, 0.12], blue: [0.18, 0.35, 0.66] };
const PAPERS = [['a4', 'A4', '210 × 297 mm'], ['letter', 'Letter', '8.5 × 11 in'], ['legal', 'Legal', '8.5 × 14 in'], ['a3', 'A3', '297 × 420 mm'], ['a5', 'A5', '148 × 210 mm']];

export function pageTools(ctx) {
  const { state, cur, applyChange, runOp, opt, renderPage, toast, parseRanges, escapeHtml, baseName } = ctx;
  const n = () => state.pdf.numPages;
  const plural = (k, w) => `${k} ${w}${k === 1 ? '' : 's'}`;

  // ---------- shared bits ----------
  const pagesBlock = (p, { current = true } = {}) => `<h5>Pages</h5><div class="td-options row">
      ${opt(p + 'Which', 'all', 'All pages', plural(n(), 'page'), true)}
      ${current ? opt(p + 'Which', 'cur', 'This page', `Page ${cur() + 1}`) : ''}
      ${opt(p + 'Which', 'range', 'Choose', `<input id="${p}Ranges" type="text" placeholder="e.g. 2-5" autocomplete="off">`)}
    </div>`;
  const pagesFrom = (d, p) => {
    const w = d.querySelector(`[name=${p}Which]:checked`).value;
    if (w === 'all') return null;
    if (w === 'cur') return [cur()];
    const v = d.querySelector(`#${p}Ranges`).value;
    if (!v.trim()) throw new Error('Type the pages, e.g. 2-5.');
    return parseRanges(v, n());
  };
  const wirePages = (d, p, upd) => {
    const r = d.querySelector(`#${p}Ranges`);
    r.addEventListener('focus', () => { r.closest('.td-opt').querySelector('input[type=radio]').checked = true; upd(); });
  };
  const swatches = (name, keys, def) => `<div class="td-swatches">${keys.map((k) => `<label title="${k}"><input type="radio" name="${name}" value="${k}" ${k === def ? 'checked' : ''}><i style="background:rgb(${COLORS[k].map((v) => Math.round(v * 255)).join(',')})"></i></label>`).join('')}</div>`;

  /** Render the current page once into a preview canvas; returns a redraw(fn) helper. */
  async function preview(canvas, maxW = 260, maxH = 340) {
    const page = await state.pdf.getPage(cur() + 1);
    const vp = page.getViewport({ scale: 1 });
    const s = Math.min(maxW / vp.width, maxH / vp.height);
    const { canvas: base } = await renderPage(state.pdf, cur() + 1, s * devicePixelRatio);
    canvas.width = Math.round(vp.width * s * devicePixelRatio); canvas.height = Math.round(vp.height * s * devicePixelRatio);
    canvas.style.width = Math.round(vp.width * s) + 'px'; canvas.style.height = Math.round(vp.height * s) + 'px';
    const g = canvas.getContext('2d');
    const k = s * devicePixelRatio;
    return {
      W: vp.width, H: vp.height, k, base, g,
      draw(fn) { g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.drawImage(base, 0, 0, canvas.width, canvas.height); fn?.(g, k); },
    };
  }
  /** Draw text stamps on a preview the way the worker lays them out. */
  function drawStamps(pv, spec, pageNo) {
    pv.draw((g, k) => {
      const measure = (text, size, bold) => { g.font = `${bold ? 'bold ' : ''}100px Helvetica, Arial, sans-serif`; return (g.measureText(text).width / 100) * size; };
      const vars = stampVars(spec, pageNo, Math.max(1, spec.count || 1));
      for (const it of spec.items) {
        const text = expandTemplate(it.text ?? '', vars);
        if (!text.trim()) continue;
        const p = placeText(pv.W, pv.H, it, text, measure, spec.margin ?? 36);
        g.save();
        g.globalAlpha = it.opacity ?? 1;
        g.fillStyle = `rgb(${(it.color || [0, 0, 0]).map((v) => Math.round(v * 255)).join(',')})`;
        g.font = `${it.bold ? 'bold ' : ''}${p.size * k}px Helvetica, Arial, sans-serif`;
        g.translate(p.dx * k, (pv.H - p.dy) * k);
        g.rotate((-p.angle * Math.PI) / 180);
        g.fillText(text, 0, 0);
        g.restore();
      }
    });
  }
  const today = () => new Date().toLocaleDateString();
  async function runStamp(label, spec) {
    const out = await applyChange(label, (b) => runOp('stamp', { bytes: b, spec }));
    if (out) toast(`${label}: done. Use Undo to take it off again.`, 'ok');
  }

  return {
    // ---------------------------------------------------------------- watermark
    watermark: async () => {
      let pv, img = null, imgEl = null;
      const r = await toolDialog({
        id: 'watermark', title: 'Watermark', icon: 'stamp', ok: 'Add watermark', wide: true,
        intro: 'Text or a logo across your pages, see-through so the page stays readable.',
        body: `<div class="td-split"><div class="td-col">
            <div class="td-options row">${opt('wmType', 'text', 'Text', 'A word or phrase', true)}${opt('wmType', 'image', 'Image', 'A logo or stamp')}</div>
            <div data-for="text" class="td-col">
              <label class="td-field"><span>Text</span><input id="wmText" type="text" value="CONFIDENTIAL" autocomplete="off" autofocus></label>
              <div class="td-options row">${opt('wmStyle', '45', 'Diagonal', 'Corner to corner', true)}${opt('wmStyle', '0', 'Straight', 'Across the middle')}</div>
              <div class="td-row"><span>Colour</span>${swatches('wmColor', ['gray', 'red', 'black', 'blue'], 'gray')}</div>
            </div>
            <div data-for="image" class="td-col" hidden>
              <label class="td-field"><span>Image</span><input id="wmFile" type="file" accept="image/png,image/jpeg,image/webp,image/gif"></label>
              <label class="td-row"><span>Width</span><input id="wmScale" type="range" min="10" max="90" value="45"><output id="wmScaleOut">45%</output></label>
            </div>
            <label class="td-row"><span>Opacity</span><input id="wmOpacity" type="range" min="5" max="100" value="20"><output id="wmOpOut">20%</output></label>
            ${pagesBlock('wm')}
          </div><div class="td-preview"><canvas id="wmCanvas"></canvas><small class="muted">Preview of page ${cur() + 1}</small></div></div>`,
        setup: async (d, api) => {
          const $d = (s) => d.querySelector(s);
          const upd = () => {
            const type = $d('[name=wmType]:checked').value;
            d.querySelectorAll('[data-for]').forEach((el) => (el.hidden = el.dataset.for !== type));
            $d('#wmOpOut').textContent = $d('#wmOpacity').value + '%';
            $d('#wmScaleOut').textContent = $d('#wmScale').value + '%';
            const op = +$d('#wmOpacity').value / 100;
            let ok = true;
            try { pagesFrom(d, 'wm'); } catch { ok = false; }
            if (type === 'text') {
              ok &&= !!$d('#wmText').value.trim();
              pv && drawStamps(pv, { items: [{ text: $d('#wmText').value, pos: 'c', size: 'auto', angle: +$d('[name=wmStyle]:checked').value, color: COLORS[$d('[name=wmColor]:checked').value], opacity: op, bold: true }] }, 0);
            } else {
              ok &&= !!img;
              pv?.draw((g, k) => {
                if (!imgEl) return;
                let w = pv.W * (+$d('#wmScale').value / 100), h = (w * imgEl.naturalHeight) / imgEl.naturalWidth;
                if (h > pv.H * 0.9) { h = pv.H * 0.9; w = (h * imgEl.naturalWidth) / imgEl.naturalHeight; }
                g.globalAlpha = op; g.drawImage(imgEl, ((pv.W - w) / 2) * k, ((pv.H - h) / 2) * k, w * k, h * k);
              });
            }
            api.ready(ok);
          };
          $d('#wmFile').onchange = async () => {
            const f = $d('#wmFile').files[0]; if (!f) return;
            img = { bytes: new Uint8Array(await f.arrayBuffer()), type: f.type };
            imgEl = new Image(); imgEl.onload = upd; imgEl.src = URL.createObjectURL(f);
          };
          wirePages(d, 'wm', upd);
          d.addEventListener('input', upd); d.addEventListener('change', upd);
          upd();
          pv = await preview($d('#wmCanvas'));
          upd();
        },
        submit: (d) => {
          const $d = (s) => d.querySelector(s);
          const pages = pagesFrom(d, 'wm'), opacity = +$d('#wmOpacity').value / 100;
          if ($d('[name=wmType]:checked').value === 'image') {
            if (!img) throw new Error('Choose an image.');
            return { image: img, opts: { scale: +$d('#wmScale').value / 100, opacity, pages } };
          }
          return { spec: { items: [{ text: $d('#wmText').value.trim(), pos: 'c', size: 'auto', angle: +$d('[name=wmStyle]:checked').value, color: COLORS[$d('[name=wmColor]:checked').value], opacity, bold: true }], pages } };
        },
      });
      if (!r) return;
      if (r.image) { const out = await applyChange('Watermark', (b) => runOp('imageStamp', { bytes: b, image: r.image, opts: r.opts })); if (out) toast('Watermark added. Use Undo to take it off again.', 'ok'); }
      else runStamp('Watermark', r.spec);
    },

    // ---------------------------------------------------------------- page numbers
    pageNumbers: async () => {
      let pv;
      const FORMATS = [['{page}', '1'], ['Page {page}', 'Page 1'], ['Page {page} of {total}', 'Page 1 of 9'], ['{page} / {total}', '1 / 9'], ['– {page} –', '– 1 –']];
      const POS = [['tl', 'Top left'], ['tc', 'Top centre'], ['tr', 'Top right'], ['bl', 'Bottom left'], ['bc', 'Bottom centre'], ['br', 'Bottom right']];
      const specFrom = (d) => {
        const $d = (s) => d.querySelector(s);
        const pages = pagesFrom(d, 'pn');
        const skipFirst = $d('#pnSkip').checked;
        const count = (pages ?? [...Array(n()).keys()]).filter((i) => !(skipFirst && i === 0)).length;
        return { items: [{ text: $d('#pnFormat').value, pos: $d('[name=pnPos]:checked').value, size: +$d('#pnSize').value, color: COLORS.black }], pages, skipFirst, start: Math.max(0, Math.floor(+$d('#pnStart').value || 1)), count };
      };
      const spec = await toolDialog({
        id: 'pageNumbers', title: 'Page numbers', icon: 'list-ordered', ok: 'Add page numbers', wide: true,
        intro: 'Numbers are written into the pages, so they print and show in every PDF reader.',
        body: `<div class="td-split"><div class="td-col">
            <h5>Position</h5><div class="td-posgrid">${POS.map(([v, l]) => `<label title="${l}"><input type="radio" name="pnPos" value="${v}" ${v === 'bc' ? 'checked' : ''}><i></i></label>`).join('')}</div>
            <div class="td-row"><label class="td-field"><span>Format</span><select id="pnFormat">${FORMATS.map(([v, l]) => `<option value="${escapeHtml(v)}">${l}</option>`).join('')}</select></label>
              <label class="td-field"><span>Size</span><select id="pnSize"><option>8</option><option selected>10</option><option>12</option><option>14</option></select></label>
              <label class="td-field"><span>First number</span><input id="pnStart" type="number" min="0" value="1"></label></div>
            <label class="td-check"><input type="checkbox" id="pnSkip"> Skip the first page (cover)</label>
            ${pagesBlock('pn', { current: false })}
          </div><div class="td-preview"><canvas id="pnCanvas"></canvas><small class="muted">Preview of page ${cur() + 1}</small></div></div>`,
        setup: async (d, api) => {
          const upd = () => {
            try { const s = specFrom(d); api.ready(s.count > 0); api.summary(`${plural(s.count, 'page')} numbered`); pv && drawStamps(pv, s, cur()); } catch { api.ready(false); api.summary(''); }
          };
          wirePages(d, 'pn', upd);
          d.addEventListener('input', upd); d.addEventListener('change', upd);
          pv = await preview(d.querySelector('#pnCanvas'));
          upd();
        },
        submit: specFrom,
      });
      if (spec) runStamp('Page numbers', spec);
    },

    // ---------------------------------------------------------------- header & footer, Bates
    headerFooter: async () => {
      let pv, lastInput = null;
      const slots = [['tl', 'Header left'], ['tc', 'Header centre'], ['tr', 'Header right'], ['bl', 'Footer left'], ['bc', 'Footer centre'], ['br', 'Footer right']];
      const specFrom = (d) => {
        const $d = (s) => d.querySelector(s);
        const items = slots.map(([pos]) => ({ text: $d(`#hf_${pos}`).value, pos, size: +$d('#hfSize').value, color: COLORS[$d('[name=hfColor]:checked').value] })).filter((i) => i.text.trim());
        const pages = pagesFrom(d, 'hf'), skipFirst = $d('#hfSkip').checked;
        const count = (pages ?? [...Array(n()).keys()]).filter((i) => !(skipFirst && i === 0)).length;
        const usesBates = items.some((i) => /\{bates\}/i.test(i.text));
        return {
          items, pages, skipFirst, count, date: today(), file: state.name,
          bates: usesBates ? { prefix: $d('#hfBPrefix').value, start: Math.max(0, Math.floor(+$d('#hfBStart').value || 1)), digits: Math.min(12, Math.max(1, Math.floor(+$d('#hfBDigits').value || 6))) } : null,
        };
      };
      const spec = await toolDialog({
        id: 'headerFooter', title: 'Header & footer', icon: 'panel-top', ok: 'Add to pages', wide: true,
        intro: 'Type text for any corner. Click a tag to insert page numbers, the date, the file name or a Bates number.',
        body: `<div class="td-split"><div class="td-col">
            <div class="td-hf">${slots.map(([pos, l]) => `<label class="td-field"><span>${l}</span><input id="hf_${pos}" type="text" autocomplete="off" ${pos === 'tl' ? 'autofocus' : ''}></label>`).join('')}</div>
            <div class="td-chips td-tags"><span class="muted small">Insert</span><button type="button" data-tag="{page}">Page</button><button type="button" data-tag="{total}">Total pages</button><button type="button" data-tag="{date}">Date</button><button type="button" data-tag="{file}">File name</button><button type="button" data-tag="{bates}">Bates number</button></div>
            <fieldset class="td-perms" id="hfBates" hidden><legend>Bates numbering</legend>
              <div class="td-row"><label class="td-field"><span>Prefix</span><input id="hfBPrefix" type="text" value="DOC-" autocomplete="off"></label>
              <label class="td-field"><span>Start at</span><input id="hfBStart" type="number" min="0" value="1"></label>
              <label class="td-field"><span>Digits</span><input id="hfBDigits" type="number" min="1" max="12" value="6"></label></div>
            </fieldset>
            <div class="td-row"><label class="td-field"><span>Size</span><select id="hfSize"><option>8</option><option selected>9</option><option>10</option><option>12</option></select></label>
              <span>Colour</span>${swatches('hfColor', ['black', 'gray', 'red'], 'gray')}</div>
            <label class="td-check"><input type="checkbox" id="hfSkip"> Skip the first page (cover)</label>
            ${pagesBlock('hf', { current: false })}
          </div><div class="td-preview"><canvas id="hfCanvas"></canvas><small class="muted">Preview of page ${cur() + 1}</small></div></div>`,
        setup: async (d, api) => {
          const upd = () => {
            try {
              const s = specFrom(d);
              d.querySelector('#hfBates').hidden = !s.bates;
              api.ready(s.items.length > 0 && s.count > 0);
              api.summary(s.items.length ? `${plural(s.count, 'page')}` : 'Type text in at least one box');
              pv && drawStamps(pv, s, cur());
            } catch { api.ready(false); }
          };
          d.querySelectorAll('.td-hf input').forEach((i) => i.addEventListener('focus', () => (lastInput = i)));
          d.querySelector('.td-tags').onclick = (e) => {
            const tag = e.target.closest('[data-tag]')?.dataset.tag; if (!tag) return;
            const i = lastInput || d.querySelector('#hf_bc');
            const a = i.selectionStart ?? i.value.length, b = i.selectionEnd ?? a;
            i.value = i.value.slice(0, a) + tag + i.value.slice(b); i.focus(); i.setSelectionRange(a + tag.length, a + tag.length);
            upd();
          };
          wirePages(d, 'hf', upd);
          d.addEventListener('input', upd); d.addEventListener('change', upd);
          upd();
          pv = await preview(d.querySelector('#hfCanvas'));
          upd();
        },
        submit: specFrom,
      });
      if (spec) runStamp('Header & footer', spec);
    },

    // ---------------------------------------------------------------- crop
    crop: async () => {
      let pv, rect = { x: 0.05, y: 0.05, w: 0.9, h: 0.9 };
      const r = await toolDialog({
        id: 'crop', title: 'Crop pages', icon: 'crop', ok: 'Crop', wide: true,
        intro: 'Drag the frame or its corners to choose what stays visible.',
        body: `<div class="td-split"><div class="td-col">
            <div class="td-chips"><button type="button" data-act="auto">Trim white margins</button><button type="button" data-act="reset">Whole page</button></div>
            <p class="td-cropinfo muted small"></p>
            ${pagesBlock('cr')}
            <label class="td-check"><input type="checkbox" id="crRemove"> Also delete what is outside the frame</label>
            <p class="muted small">Without this, the cut-off parts are only hidden and come back if the crop is removed. With it, they are deleted from the file. Text touching the edge goes too.</p>
          </div><div class="td-preview"><div class="td-cropwrap"><canvas id="crCanvas"></canvas><div class="td-cropbox" hidden><i data-h="nw"></i><i data-h="ne"></i><i data-h="sw"></i><i data-h="se"></i></div></div><small class="muted">Page ${cur() + 1}</small></div></div>`,
        setup: async (d, api) => {
          const box = d.querySelector('.td-cropbox'), wrap = d.querySelector('.td-cropwrap'), info = d.querySelector('.td-cropinfo');
          const mm = (pt) => Math.round((pt * 25.4) / 72);
          const sync = () => {
            Object.assign(box.style, { left: rect.x * 100 + '%', top: rect.y * 100 + '%', width: rect.w * 100 + '%', height: rect.h * 100 + '%' });
            if (pv) info.textContent = `New size: ${mm(rect.w * pv.W)} × ${mm(rect.h * pv.H)} mm`;
            let ok = rect.w > 0.02 && rect.h > 0.02;
            try { pagesFrom(d, 'cr'); } catch { ok = false; }
            api.ready(ok);
          };
          pv = await preview(d.querySelector('#crCanvas'), 300, 400);
          pv.draw();
          box.hidden = false;
          // pointer: drag a corner to resize, inside to move, outside to draw a new frame
          let drag = null;
          const pt = (e) => { const b = wrap.getBoundingClientRect(); return [Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)), Math.min(1, Math.max(0, (e.clientY - b.top) / b.height))]; };
          wrap.addEventListener('pointerdown', (e) => {
            e.preventDefault(); wrap.setPointerCapture(e.pointerId);
            const [x, y] = pt(e), h = e.target.dataset?.h;
            if (h) drag = { mode: h, r0: { ...rect } };
            else if (e.target === box) drag = { mode: 'move', x, y, r0: { ...rect } };
            else { drag = { mode: 'se', r0: { x, y, w: 0, h: 0 } }; rect = { ...drag.r0 }; }
          });
          wrap.addEventListener('pointermove', (e) => {
            if (!drag) return;
            const [x, y] = pt(e), r0 = drag.r0;
            if (drag.mode === 'move') { rect.x = Math.min(1 - r0.w, Math.max(0, r0.x + x - drag.x)); rect.y = Math.min(1 - r0.h, Math.max(0, r0.y + y - drag.y)); }
            else {
              let x0 = r0.x, y0 = r0.y, x1 = r0.x + r0.w, y1 = r0.y + r0.h;
              if (drag.mode.includes('w')) x0 = x; else x1 = x;
              if (drag.mode.includes('n')) y0 = y; else y1 = y;
              rect = { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) };
            }
            sync();
          });
          wrap.addEventListener('pointerup', () => { drag = null; });
          d.querySelector('[data-act=reset]').onclick = () => { rect = { x: 0, y: 0, w: 1, h: 1 }; sync(); };
          d.querySelector('[data-act=auto]').onclick = () => {
            // bounding box of everything that is not (near) white, on a fresh render
            const c = pv.base, g = c.getContext('2d'), { width: w, height: h } = c, px = g.getImageData(0, 0, w, h).data;
            let x0 = w, y0 = h, x1 = -1, y1 = -1;
            for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = (y * w + x) * 4; if (px[o] < 235 || px[o + 1] < 235 || px[o + 2] < 235) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } }
            if (x1 < 0) return toast('This page looks empty.');
            const pad = 0.015;
            rect = { x: Math.max(0, x0 / w - pad), y: Math.max(0, y0 / h - pad) };
            rect.w = Math.min(1, x1 / w + pad) - rect.x; rect.h = Math.min(1, y1 / h + pad) - rect.y;
            sync();
          };
          wirePages(d, 'cr', sync);
          d.addEventListener('change', sync); d.addEventListener('input', sync);
          sync();
        },
        submit: (d) => ({ pages: pagesFrom(d, 'cr') ?? [...Array(n()).keys()], rect: { ...rect }, removeOutside: d.querySelector('#crRemove').checked }),
      });
      if (!r) return;
      const out = await applyChange('Crop', (b) => runOp('crop', { bytes: b, ...r }));
      if (out) toast(`Cropped ${plural(r.pages.length, 'page')}.`, 'ok');
    },

    // ---------------------------------------------------------------- resize
    resize: async () => {
      const page = await state.pdf.getPage(cur() + 1), vp = page.getViewport({ scale: 1 });
      const now = `${Math.round((vp.width * 25.4) / 72)} × ${Math.round((vp.height * 25.4) / 72)} mm`;
      const r = await toolDialog({
        id: 'resize', title: 'Change page size', icon: 'scaling', ok: 'Resize pages',
        intro: `Puts pages on a new paper size and scales the content to fit. This page is ${now} now.`,
        body: `<h5>Paper</h5><div class="td-options row wrap">${PAPERS.map(([v, l, s], i) => opt('rsSize', v, l, s, i === 0)).join('')}</div>
          <h5>Margin</h5><div class="td-options row">${opt('rsMargin', '0', 'None', 'Edge to edge', true)}${opt('rsMargin', '18', 'Small', '6 mm')}${opt('rsMargin', '36', 'Normal', '13 mm')}</div>
          ${pagesBlock('rs')}
          <p class="muted small">Landscape pages get landscape paper. Links and form fields move with the content.</p>`,
        setup: (d, api) => { const upd = () => { try { pagesFrom(d, 'rs'); api.ready(true); } catch { api.ready(false); } }; wirePages(d, 'rs', upd); d.addEventListener('input', upd); d.addEventListener('change', upd); upd(); },
        submit: (d) => ({ size: d.querySelector('[name=rsSize]:checked').value, margin: +d.querySelector('[name=rsMargin]:checked').value, pages: pagesFrom(d, 'rs') }),
      });
      if (!r) return;
      const out = await applyChange('Change page size', (b) => runOp('resize', { bytes: b, ...r }));
      if (out) toast(`Pages are now ${PAPERS.find((p) => p[0] === r.size)[1]}.`, 'ok');
    },

    // ---------------------------------------------------------------- flatten
    flatten: async () => {
      const r = await toolDialog({
        id: 'flatten', title: 'Flatten', icon: 'layers-2', ok: 'Flatten',
        intro: 'Turns form fields, comments, drawings and signatures into a fixed part of the page, so they look the same everywhere and can no longer be changed.',
        body: `<div class="td-options">
          ${opt('flWhat', 'both', 'Forms and annotations', 'Everything that sits on top of the page', true)}
          ${opt('flWhat', 'widgets', 'Only form fields', 'Keeps comments editable')}
          ${opt('flWhat', 'annots', 'Only annotations', 'Highlights, notes, drawings, signatures; keeps forms fillable')}
        </div>`,
        submit: (d) => d.querySelector('[name=flWhat]:checked').value,
      });
      if (!r) return;
      const out = await applyChange('Flatten', (b) => runOp('flatten', { bytes: b, annots: r !== 'widgets', widgets: r !== 'annots' }));
      if (out) toast('Flattened. Use Undo if you need to edit them again.', 'ok');
    },

    // ---------------------------------------------------------------- repair
    repair: async () => {
      let fixed = false;
      const out = await applyChange('Repair', async (b) => { const r = await runOp('repair', { bytes: b }); fixed = r.repaired; return r.bytes; });
      if (out) toast(fixed ? 'Repaired: the damaged file structure was rebuilt.' : 'No damage found. The file was rewritten cleanly.', 'ok', 6000);
    },
  };

  function toolDialog(o) { return ctx.toolDialog(o); }
}

/** Open-time fallback: rebuild a file pdf.js could not read. Returns repaired bytes or null. */
export async function tryRepair(runOp, bytes) {
  try { const r = await runOp('repair', { bytes: bytes.slice() }); return r.bytes; } catch { return null; }
}
