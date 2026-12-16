// Page-geometry operations built on pdf-lib: stamps (watermark, page numbers, header/footer,
// Bates numbers), crop and resize. Pure functions over a loaded PDFDocument, so they run in the
// PDF worker and in Node tests alike.
//
// Coordinates: callers think in the *displayed* page (what the user sees, after /Rotate and the
// crop box). These helpers map that onto PDF user space, so stamps come out upright and in the
// right corner on rotated and cropped pages too.
import { placeText, expandTemplate, stampVars } from './stamplayout.js';
import { PDFName, PDFArray, PDFNumber, PDFDict, PDFRef, StandardFonts, rgb, degrees, pushGraphicsState, popGraphicsState, concatTransformationMatrix } from 'pdf-lib';

/** The visible box of a page and how to map displayed coordinates (origin bottom-left) to user space. */
export function pageFrame(page) {
  const { x: x0, y: y0, width: w, height: h } = page.getCropBox();
  const r = ((page.getRotation().angle % 360) + 360) % 360;
  const W = r % 180 ? h : w, H = r % 180 ? w : h;
  const toUser = (dx, dy) => {
    if (r === 90) return [x0 + w - dy, y0 + dx];
    if (r === 180) return [x0 + w - dx, y0 + h - dy];
    if (r === 270) return [x0 + dy, y0 + h - dx];
    return [x0 + dx, y0 + dy];
  };
  return { W, H, r, toUser, box: { x0, y0, w, h } };
}

/**
 * Wrap the page's existing content in q ... Q, so a content stream that leaves the graphics
 * state changed (a common quirk) cannot shift or recolour anything drawn after it.
 * `pre` adds operators right after the q (used by resize for its scaling matrix).
 */
export function isolateContent(doc, page, pre = []) {
  const ctx = doc.context, node = page.node;
  const contents = node.get(PDFName.of('Contents'));
  const arr = ctx.obj([]);
  arr.push(ctx.register(ctx.contentStream([pushGraphicsState(), ...pre])));
  const old = contents ? ctx.lookup(contents) : null;
  if (old instanceof PDFArray) for (const c of old.asArray()) arr.push(c);
  else if (contents) arr.push(contents);
  arr.push(ctx.register(ctx.contentStream([popGraphicsState()])));
  node.set(PDFName.of('Contents'), arr);
}

// ------------------------------------------------------------------ stamps

export { expandTemplate };

/** Zero-based page indices a stamp applies to. `pages` null = all; skipFirst drops the cover page. */
export function stampPages(count, { pages = null, skipFirst = false } = {}) {
  let idx = pages ? [...new Set(pages)].filter((i) => i >= 0 && i < count).sort((a, b) => a - b) : [...Array(count).keys()];
  if (skipFirst) idx = idx.filter((i) => i !== 0);
  return idx;
}

/**
 * Lay out text stamps. Returns draws in user space: [{ pageIndex, x, y, angle, size, text, ... }].
 * spec: {
 *   items: [{ text, pos: 'tl'|'tc'|'tr'|'bl'|'bc'|'br'|'c', size (pt, or 'auto' for a watermark that fills the page),
 *             angle (degrees, counter-clockwise on the displayed page; centre only), color: [r,g,b] 0..1, opacity 0..1, bold }],
 *   pages, skipFirst, margin (pt), start (number of the first stamped page), date, file,
 *   bates: { prefix, start, digits, suffix }
 * }
 * measure(text, size, bold) -> width in pt.
 */
export function planTextStamps(doc, spec, measure) {
  const pages = doc.getPages();
  const idx = stampPages(pages.length, spec);
  const margin = spec.margin ?? 36;
  const draws = [];
  idx.forEach((pageIndex, k) => {
    const f = pageFrame(pages[pageIndex]);
    const vars = stampVars(spec, k, idx.length);
    for (const it of spec.items) {
      const text = expandTemplate(it.text ?? '', vars).replace(/[\r\n\t]+/g, ' ');
      if (!text.trim()) continue;
      const { dx, dy, angle, size } = placeText(f.W, f.H, it, text, measure, margin);
      const [x, y] = f.toUser(dx, dy);
      draws.push({ pageIndex, x, y, angle: (angle + f.r) % 360, size, text, bold: !!it.bold, color: it.color || [0, 0, 0], opacity: it.opacity ?? 1 });
    }
  });
  return draws;
}

/** True when every stamp text can be written with the standard (WinAnsi) Helvetica. */
export function winAnsiOk(text) {
  // WinAnsi = Latin-1 plus a few typographic characters
  return [...text].every((ch) => { const c = ch.codePointAt(0); return (c >= 32 && c <= 126) || (c >= 160 && c <= 255) || '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ'.includes(ch); });
}

/** Draw planned text stamps with pdf-lib's standard Helvetica. */
export async function drawTextStampsPdfLib(doc, draws) {
  const fonts = { false: await doc.embedFont(StandardFonts.Helvetica), true: await doc.embedFont(StandardFonts.HelveticaBold) };
  const pages = doc.getPages();
  for (const d of draws) {
    pages[d.pageIndex].drawText(d.text, { x: d.x, y: d.y, size: d.size, font: fonts[d.bold], color: rgb(...d.color), opacity: d.opacity, rotate: degrees(d.angle) });
  }
}

export const helveticaMeasure = async (doc) => {
  const f = { false: await doc.embedFont(StandardFonts.Helvetica), true: await doc.embedFont(StandardFonts.HelveticaBold) };
  return (text, size, bold) => f[!!bold].widthOfTextAtSize(text, size);
};

/**
 * Image watermark: image = pdf-lib embedded image; scale = fraction of the displayed page width;
 * pos as for text; angle and opacity as for text.
 */
export function drawImageStamps(doc, image, { scale = 0.5, pos = 'c', angle = 0, opacity = 0.3, margin = 36, pages, skipFirst } = {}) {
  const all = doc.getPages();
  for (const i of stampPages(all.length, { pages, skipFirst })) {
    const page = all[i], f = pageFrame(page);
    let w = f.W * scale, h = (w * image.height) / image.width;
    if (h > f.H * 0.9) { h = f.H * 0.9; w = (h * image.width) / image.height; }
    let dx, dy;
    const a = pos === 'c' ? angle : 0;
    if (pos === 'c') {
      const r = (a * Math.PI) / 180, cos = Math.cos(r), sin = Math.sin(r);
      dx = f.W / 2 - (cos * w / 2 - sin * h / 2);
      dy = f.H / 2 - (sin * w / 2 + cos * h / 2);
    } else {
      dx = pos[1] === 'l' ? margin : pos[1] === 'r' ? f.W - margin - w : (f.W - w) / 2;
      dy = pos[0] === 't' ? f.H - margin - h : margin;
    }
    const [x, y] = f.toUser(dx, dy);
    page.drawImage(image, { x, y, width: w, height: h, rotate: degrees((a + f.r) % 360), opacity });
  }
}

// ------------------------------------------------------------------ crop

/**
 * Crop pages to a rectangle given as fractions of the displayed page, origin top-left:
 * rect = { x, y, w, h }. The new crop box is intersected with the old one.
 */
export function cropPages(doc, pageIdx, rect) {
  const pages = doc.getPages();
  for (const i of pageIdx) {
    const page = pages[i], f = pageFrame(page);
    const dx0 = rect.x * f.W, dx1 = (rect.x + rect.w) * f.W;
    const dy1 = (1 - rect.y) * f.H, dy0 = (1 - rect.y - rect.h) * f.H; // flip to bottom-left origin
    const [ax, ay] = f.toUser(dx0, dy0), [bx, by] = f.toUser(dx1, dy1);
    const x0 = Math.max(Math.min(ax, bx), f.box.x0), y0 = Math.max(Math.min(ay, by), f.box.y0);
    const x1 = Math.min(Math.max(ax, bx), f.box.x0 + f.box.w), y1 = Math.min(Math.max(ay, by), f.box.y0 + f.box.h);
    if (x1 - x0 < 1 || y1 - y0 < 1) throw new Error('The crop area is empty.');
    page.setCropBox(x0, y0, x1 - x0, y1 - y0);
    // keep the other boxes inside the new visible area so printers and viewers agree
    for (const k of ['TrimBox', 'BleedBox', 'ArtBox']) page.node.delete(PDFName.of(k));
  }
}

// ------------------------------------------------------------------ resize

export const PAPER = { a3: [841.89, 1190.55], a4: [595.28, 841.89], a5: [419.53, 595.28], letter: [612, 792], legal: [612, 1008], tabloid: [792, 1224] };

/**
 * Put every chosen page on a new paper size, scaling the content to fit (proportions kept, centred).
 * Orientation follows each page: landscape pages get landscape paper. Links, form fields and
 * annotations move with the content.
 */
export function resizePages(doc, pageIdx, { size = 'a4', margin = 0 } = {}) {
  const pages = doc.getPages(), ctx = doc.context;
  const [pw, ph] = Array.isArray(size) ? size : PAPER[size];
  if (!pw) throw new Error('Unknown paper size.');
  for (const i of pageIdx) {
    const page = pages[i], f = pageFrame(page);
    const landscape = f.W > f.H;
    const [DW, DH] = landscape ? [Math.max(pw, ph), Math.min(pw, ph)] : [Math.min(pw, ph), Math.max(pw, ph)];
    const [UW, UH] = f.r % 180 ? [DH, DW] : [DW, DH]; // new box in user space
    const { x0, y0, w, h } = f.box;
    const s = Math.min((UW - 2 * margin) / w, (UH - 2 * margin) / h);
    const tx = (UW - w * s) / 2 - x0 * s, ty = (UH - h * s) / 2 - y0 * s;
    const m = (x, y) => [x * s + tx, y * s + ty];
    isolateContent(doc, page, [concatTransformationMatrix(s, 0, 0, s, tx, ty)]);
    page.setMediaBox(0, 0, UW, UH);
    for (const k of ['CropBox', 'TrimBox', 'BleedBox', 'ArtBox']) page.node.delete(PDFName.of(k));
    // move annotations with the content
    const annots = ctx.lookup(page.node.get(PDFName.of('Annots')));
    if (annots instanceof PDFArray) {
      for (const ref of annots.asArray()) {
        const a = ctx.lookup(ref);
        if (!(a instanceof PDFDict)) continue;
        const rect = nums(ctx, a.get(PDFName.of('Rect')));
        if (rect?.length === 4) {
          const [p, q] = [m(rect[0], rect[1]), m(rect[2], rect[3])];
          a.set(PDFName.of('Rect'), ctx.obj([p[0], p[1], q[0], q[1]]));
        }
        for (const key of ['QuadPoints', 'Vertices', 'L', 'CL']) {
          const v = nums(ctx, a.get(PDFName.of(key)));
          if (v && v.length % 2 === 0) a.set(PDFName.of(key), ctx.obj(v.map((n, j) => (j % 2 ? n * s + ty : n * s + tx))));
        }
        const ink = ctx.lookup(a.get(PDFName.of('InkList')));
        if (ink instanceof PDFArray) a.set(PDFName.of('InkList'), ctx.obj(ink.asArray().map((path) => (nums(ctx, path) || []).map((n, j) => (j % 2 ? n * s + ty : n * s + tx)))));
      }
    }
  }
}
function nums(ctx, v) {
  v = v instanceof PDFRef ? ctx.lookup(v) : v;
  if (!(v instanceof PDFArray)) return null;
  const out = v.asArray().map((x) => { x = ctx.lookup(x); return x instanceof PDFNumber ? x.asNumber() : NaN; });
  return out.some(Number.isNaN) ? null : out;
}
