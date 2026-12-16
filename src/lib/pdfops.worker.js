// All page-level PDF work runs here, off the main thread: pdf-lib for structure edits, and
// MuPDF (WASM, loaded on first use from the extension's own files) for redaction, passwords,
// clean-up and Unicode text.
import { PDFDocument, PDFName, PDFRawStream, PDFNumber, PDFDict, PDFArray, degrees } from 'pdf-lib';
import { unzlibSync } from 'fflate';
import { PDFRef, PDFStream } from 'pdf-lib';
import { editText, listImages, editImage } from './contentedit.js';
import * as mupdfOps from './muops.js';
import * as pageOps from './pageops.js';

let muP;
// a runtime URL, not a bundled import: the 10 MB WASM loads only when a MuPDF tool is used
const mupdf = () => (muP ??= import(/* @vite-ignore */ new URL('vendor/mupdf/mupdf.js', self.location.href).href));
const viaMu = (name) => async (args) => mupdfOps[name](await mupdf(), args);

const load = (bytes) => PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });

/** Remove every object no longer reachable from the document root, so deleted content leaves the file. */
function gc(doc) {
  const ctx = doc.context;
  const seen = new Set();
  const stack = [ctx.trailerInfo.Root, ctx.trailerInfo.Info, ctx.trailerInfo.Encrypt].filter(Boolean);
  while (stack.length) {
    let v = stack.pop();
    if (v instanceof PDFRef) { const k = v.toString(); if (seen.has(k)) continue; seen.add(k); v = ctx.lookup(v); }
    if (v instanceof PDFStream) v = v.dict;
    if (v instanceof PDFDict) for (const x of v.values()) stack.push(x);
    else if (v instanceof PDFArray) for (const x of v.asArray()) stack.push(x);
  }
  for (const [ref] of ctx.enumerateIndirectObjects()) if (!seen.has(ref.toString())) ctx.delete(ref);
}
const saveClean = (doc) => { gc(doc); return doc.save({ useObjectStreams: true }); };

const ops = {
  async editText({ bytes, pageIndex, target, text }) {
    const doc = await load(bytes);
    const res = await editText(doc, pageIndex, target, text);
    const out = await saveClean(doc);
    if (res.method !== 'unicode') return out;
    return mupdfOps.drawText(await mupdf(), { bytes: out, ...res.draw });
  },
  redact: viaMu('redact'),
  protect: viaMu('protect'),
  unlock: viaMu('unlock'),
  clean: viaMu('clean'),
  flatten: viaMu('flatten'),
  repair: viaMu('repair'),

  /** Text stamps: watermark, page numbers, header/footer, Bates numbers. See pageops.planTextStamps. */
  async stamp({ bytes, spec }) {
    const doc = await load(bytes);
    const idx = pageOps.stampPages(doc.getPageCount(), spec);
    if (!idx.length) throw new Error('No pages to stamp.');
    // a probe with the widest likely values tells whether Helvetica can write every stamp
    const probe = spec.items.map((it) => pageOps.expandTemplate(it.text ?? '', { page: 0, total: 0, date: spec.date, file: spec.file, bates: spec.bates?.prefix ?? '' })).join('');
    idx.forEach((i) => pageOps.isolateContent(doc, doc.getPage(i)));
    if (pageOps.winAnsiOk(probe + (spec.bates?.suffix ?? ''))) {
      const draws = pageOps.planTextStamps(doc, spec, await pageOps.helveticaMeasure(doc));
      await pageOps.drawTextStampsPdfLib(doc, draws);
      return saveClean(doc);
    }
    // other scripts: lay out with MuPDF's Unicode fonts and draw with MuPDF
    const mu = await mupdf();
    const draws = pageOps.planTextStamps(doc, spec, (text, size, bold) => mupdfOps.measureText(mu, text, size, { bold }));
    const base = await saveClean(doc);
    return mupdfOps.drawTexts(mu, {
      bytes: base,
      draws: draws.map((d) => { const a = (d.angle * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a); return { pageIndex: d.pageIndex, trm: [c, s, -s, c, d.x, d.y], fs: d.size, fill: d.color, text: d.text, bold: d.bold, opacity: d.opacity }; }),
    });
  },
  /** Image watermark. image: { bytes, type } (PNG or JPEG; other types are converted to PNG). */
  async imageStamp({ bytes, image, opts }) {
    const doc = await load(bytes);
    let img;
    if (image.type === 'image/jpeg') img = await doc.embedJpg(image.bytes);
    else if (image.type === 'image/png') img = await doc.embedPng(image.bytes);
    else {
      const bmp = await createImageBitmap(new Blob([image.bytes], { type: image.type }));
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      c.getContext('2d').drawImage(bmp, 0, 0);
      img = await doc.embedPng(new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer()));
    }
    const idx = pageOps.stampPages(doc.getPageCount(), opts);
    idx.forEach((i) => pageOps.isolateContent(doc, doc.getPage(i)));
    pageOps.drawImageStamps(doc, img, opts);
    return saveClean(doc);
  },
  /** rect: fractions of the displayed page, origin top-left. removeOutside: really delete what is cut off. */
  async crop({ bytes, pages, rect, removeOutside = false }) {
    if (removeOutside) {
      const { x, y, w, h } = rect;
      const outside = [{ x: 0, y: 0, w: 1, h: y }, { x: 0, y: y + h, w: 1, h: 1 - y - h }, { x: 0, y, w: x, h }, { x: x + w, y, w: 1 - x - w, h }].filter((r) => r.w > 1e-4 && r.h > 1e-4);
      if (outside.length) bytes = mupdfOps.redact(await mupdf(), { bytes, marks: pages.map((pageIndex) => ({ pageIndex, rects: outside })) });
    }
    const doc = await load(bytes);
    pageOps.cropPages(doc, pages, rect);
    return saveClean(doc);
  },
  async resize({ bytes, pages, size, margin }) {
    const doc = await load(bytes);
    pageOps.resizePages(doc, pages ?? doc.getPageIndices(), { size, margin });
    return saveClean(doc);
  },
  isEncrypted: async ({ bytes }) => mupdfOps.isEncrypted(await mupdf(), bytes),
  async listImages({ bytes, pageIndex }) {
    return listImages(await load(bytes), pageIndex);
  },
  async editImage({ bytes, pageIndex, id, action, dx, dy }) {
    const doc = await load(bytes);
    editImage(doc, pageIndex, id, action, dx, dy);
    return saveClean(doc);
  },
  /** In-place page edits that keep forms, links and outlines. order: [{ index, rotate }] (pages left out are deleted) */
  async reorderPages({ bytes, order }) {
    const doc = await load(bytes);
    const pages = doc.getPages();
    for (let i = pages.length - 1; i >= 0; i--) doc.removePage(i);
    for (const { index, rotate = 0 } of order) {
      const p = pages[index];
      if (rotate) p.setRotation(degrees((p.getRotation().angle + rotate + 360) % 360));
      doc.addPage(p);
    }
    return saveClean(doc);
  },
  async insertPdf({ bytes, other, at }) {
    const doc = await load(bytes);
    const src = await load(other);
    const copied = await doc.copyPages(src, src.getPageIndices());
    copied.forEach((p, k) => doc.insertPage(at + k, p));
    return saveClean(doc);
  },

  async pageCount({ bytes }) {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    return doc.getPageCount();
  },

  /** pages: [{ file: index into files, page: zero-based index, rotate: extra degrees }] */
  async assemble({ files, pages }, progress) {
    const out = await PDFDocument.create();
    const srcs = [];
    for (let i = 0; i < files.length; i++) srcs.push(await PDFDocument.load(files[i], { ignoreEncryption: true }));
    // copy in batches per source to share resources
    for (let i = 0; i < pages.length; i++) {
      const p = pages[i];
      const [copied] = await out.copyPages(srcs[p.file], [p.page]);
      if (p.rotate) copied.setRotation(degrees((copied.getRotation().angle + p.rotate + 360) % 360));
      out.addPage(copied);
      if (i % 10 === 0) progress(i / pages.length, `Page ${i + 1} of ${pages.length}`);
    }
    return out.save({ useObjectStreams: true });
  },

  /** groups: array of arrays of zero-based page indices; returns array of PDFs */
  async split({ bytes, groups }, progress) {
    const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const outs = [];
    for (let g = 0; g < groups.length; g++) {
      const out = await PDFDocument.create();
      const copied = await out.copyPages(src, groups[g]);
      copied.forEach((p) => out.addPage(p));
      outs.push(await out.save({ useObjectStreams: true }));
      progress((g + 1) / groups.length, `Part ${g + 1} of ${groups.length}`);
    }
    return outs;
  },

  /** images: [{ bytes, type }]; pageSize: 'fit' | 'a4' | 'letter'; margin in pt */
  async imagesToPdf({ images, pageSize = 'fit', margin = 0 }, progress) {
    const out = await PDFDocument.create();
    const sizes = { a4: [595.28, 841.89], letter: [612, 792] };
    for (let i = 0; i < images.length; i++) {
      let { bytes, type } = images[i];
      let img;
      if (type === 'image/jpeg') img = await out.embedJpg(bytes);
      else if (type === 'image/png') img = await out.embedPng(bytes);
      else {
        // webp, gif, bmp, avif: decode and re-encode as PNG
        const bmp = await createImageBitmap(new Blob([bytes], { type }));
        const c = new OffscreenCanvas(bmp.width, bmp.height);
        c.getContext('2d').drawImage(bmp, 0, 0);
        img = await out.embedPng(new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer()));
      }
      let [pw, ph] = pageSize === 'fit' ? [img.width + margin * 2, img.height + margin * 2] : sizes[pageSize];
      if (pageSize !== 'fit' && img.width > img.height) [pw, ph] = [ph, pw]; // landscape images on landscape pages
      const page = out.addPage([pw, ph]);
      const s = Math.min((pw - margin * 2) / img.width, (ph - margin * 2) / img.height);
      const w = img.width * s, h = img.height * s;
      page.drawImage(img, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
      progress((i + 1) / images.length, `Image ${i + 1} of ${images.length}`);
    }
    return out.save({ useObjectStreams: true });
  },

  /**
   * Compress by recompressing embedded photos/scans (text and vectors stay intact),
   * then rewriting the file with object streams.
   * level: 'light' | 'balanced' | 'strong'
   */
  async compress({ bytes, level = 'balanced', stripMetadata = false }, progress) {
    const presets = { light: { maxDim: 2400, q: 0.85 }, balanced: { maxDim: 1600, q: 0.7 }, strong: { maxDim: 1100, q: 0.5 } };
    const { maxDim, q } = presets[level] || presets.balanced;
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    const ctx = doc.context;
    const objs = ctx.enumerateIndirectObjects();
    let done = 0, changed = 0;
    for (const [ref, obj] of level === 'none' ? [] : objs) {
      done++;
      if (!(obj instanceof PDFRawStream)) continue;
      const dict = obj.dict;
      if (dict.get(PDFName.of('Subtype')) !== PDFName.of('Image')) continue;
      try {
        const replaced = await recompressImage(ctx, dict, obj.contents, maxDim, q);
        if (replaced) { ctx.assign(ref, replaced); changed++; }
      } catch { /* leave the image as it was */ }
      if (done % 20 === 0) progress(done / objs.length, `Optimising images (${changed} recompressed)`);
    }
    if (stripMetadata) {
      doc.setTitle(''); doc.setAuthor(''); doc.setSubject(''); doc.setKeywords([]); doc.setCreator(''); doc.setProducer('');
      doc.catalog.delete(PDFName.of('Metadata'));
    }
    const saved = await doc.save({ useObjectStreams: true });
    if (stripMetadata) return { bytes: saved, changed, improved: true };
    return { bytes: saved.byteLength < bytes.byteLength ? saved : bytes, changed, improved: saved.byteLength < bytes.byteLength };
  },
};

function nameOf(v) { return v instanceof PDFName ? v.decodeText?.() ?? v.asString().slice(1) : null; }

function colorComponents(ctx, cs) {
  cs = ctx.lookup(cs);
  if (cs === PDFName.of('DeviceRGB')) return 3;
  if (cs === PDFName.of('DeviceGray')) return 1;
  if (cs instanceof PDFArray && cs.get(0) === PDFName.of('ICCBased')) {
    const icc = ctx.lookup(cs.get(1));
    const n = icc?.dict?.get(PDFName.of('N'));
    if (n instanceof PDFNumber && (n.asNumber() === 3 || n.asNumber() === 1)) return n.asNumber();
  }
  return 0; // CMYK, Indexed, Lab, etc: leave alone
}

async function recompressImage(ctx, dict, contents, maxDim, q) {
  if (dict.get(PDFName.of('ImageMask'))) return null;
  if (dict.get(PDFName.of('Decode'))) return null;
  const filter = ctx.lookup(dict.get(PDFName.of('Filter')));
  const fname = filter instanceof PDFArray ? (filter.size() === 1 ? filter.get(0) : null) : filter;
  const w = ctx.lookup(dict.get(PDFName.of('Width')))?.asNumber?.();
  const h = ctx.lookup(dict.get(PDFName.of('Height')))?.asNumber?.();
  const bpc = ctx.lookup(dict.get(PDFName.of('BitsPerComponent')))?.asNumber?.();
  const ncomp = colorComponents(ctx, dict.get(PDFName.of('ColorSpace')));
  if (!w || !h || !ncomp || w * h < 40_000) return null; // tiny images are not worth it

  let bitmap;
  if (fname === PDFName.of('DCTDecode')) {
    bitmap = await createImageBitmap(new Blob([contents], { type: 'image/jpeg' }));
  } else if (fname === PDFName.of('FlateDecode') && bpc === 8) {
    const parms = ctx.lookup(dict.get(PDFName.of('DecodeParms')));
    const pred = parms instanceof PDFDict ? ctx.lookup(parms.get(PDFName.of('Predictor')))?.asNumber?.() ?? 1 : 1;
    let raw = unzlibSync(contents);
    if (pred >= 10) raw = unpng(raw, w, ncomp);
    else if (pred !== 1) return null;
    if (raw.length < w * h * ncomp) return null;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let i = 0, j = 0; i < w * h; i++, j += ncomp) {
      const o = i * 4;
      if (ncomp === 3) { rgba[o] = raw[j]; rgba[o + 1] = raw[j + 1]; rgba[o + 2] = raw[j + 2]; }
      else { rgba[o] = rgba[o + 1] = rgba[o + 2] = raw[j]; }
      rgba[o + 3] = 255;
    }
    bitmap = await createImageBitmap(new ImageData(rgba, w, h));
  } else return null;

  const s = Math.min(1, maxDim / Math.max(w, h));
  const nw = Math.max(1, Math.round(w * s)), nh = Math.max(1, Math.round(h * s));
  const c = new OffscreenCanvas(nw, nh);
  const g = c.getContext('2d');
  g.drawImage(bitmap, 0, 0, nw, nh);
  bitmap.close();
  let jpeg;
  if (ncomp === 1) {
    // keep it greyscale: canvas gives RGB, so encode RGB JPEG but tag as DeviceRGB
    jpeg = new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: q })).arrayBuffer());
  } else jpeg = new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: q })).arrayBuffer());
  if (jpeg.length >= contents.length * 0.9) return null; // no meaningful gain

  const nd = ctx.obj({});
  for (const [k, v] of dict.entries()) nd.set(k, v);
  nd.set(PDFName.of('Width'), PDFNumber.of(nw));
  nd.set(PDFName.of('Height'), PDFNumber.of(nh));
  nd.set(PDFName.of('ColorSpace'), PDFName.of('DeviceRGB'));
  nd.set(PDFName.of('BitsPerComponent'), PDFNumber.of(8));
  nd.set(PDFName.of('Filter'), PDFName.of('DCTDecode'));
  nd.delete(PDFName.of('DecodeParms'));
  nd.set(PDFName.of('Length'), PDFNumber.of(jpeg.length));
  return PDFRawStream.of(nd, jpeg);
}

// Undo PNG row predictors (Predictor >= 10)
function unpng(data, w, ncomp) {
  const stride = w * ncomp, rows = Math.floor(data.length / (stride + 1));
  const out = new Uint8Array(rows * stride);
  for (let y = 0; y < rows; y++) {
    const ft = data[y * (stride + 1)], src = y * (stride + 1) + 1, dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= ncomp ? out[dst + x - ncomp] : 0, b = y ? out[dst - stride + x] : 0, c = x >= ncomp && y ? out[dst - stride + x - ncomp] : 0;
      let v = data[src + x];
      if (ft === 1) v += a; else if (ft === 2) v += b; else if (ft === 3) v += (a + b) >> 1;
      else if (ft === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[dst + x] = v & 255;
    }
  }
  return out;
}

self.onmessage = async (e) => {
  const { id, op, args } = e.data;
  try {
    const result = await ops[op](args, (frac, label) => self.postMessage({ id, progress: frac, label }));
    const transfer = [];
    const collect = (v) => { if (v instanceof Uint8Array) transfer.push(v.buffer); else if (Array.isArray(v)) v.forEach(collect); else if (v && typeof v === 'object') Object.values(v).forEach(collect); };
    collect(result);
    self.postMessage({ id, result }, transfer);
  } catch (err) {
    self.postMessage({ id, error: err?.message || String(err), code: err?.code });
  }
};
