// Operations that need page rendering (pdf.js): PDF to images, OCR, true redaction.
import { PDFDocument, PDFName, StandardFonts, pushGraphicsState, popGraphicsState, beginText, endText, setFontAndSize, setTextRenderingMode, TextRenderingMode, setTextMatrix, setCharacterSpacing, showText, PDFOperator, PDFNumber } from 'pdf-lib';
import { pdfjsLib, loadPdf, renderPage, canvasToBlob } from './pdfjs.js';

/** Render pages to images. Returns [{ name, bytes }] */
export async function pdfToImages(bytes, { dpi = 150, format = 'image/png', quality = 0.9, pages, baseName = 'page' }, onProgress) {
  const pdf = await loadPdf(bytes.slice()).promise;
  const list = pages ?? [...Array(pdf.numPages).keys()];
  const out = [];
  const ext = format === 'image/png' ? 'png' : format === 'image/webp' ? 'webp' : 'jpg';
  for (let i = 0; i < list.length; i++) {
    const { canvas } = await renderPage(pdf, list[i] + 1, dpi / 72);
    const blob = await canvasToBlob(canvas, format, quality);
    out.push({ name: `${baseName}-${String(list[i] + 1).padStart(3, '0')}.${ext}`, bytes: new Uint8Array(await blob.arrayBuffer()) });
    canvas.width = canvas.height = 0;
    onProgress?.((i + 1) / list.length, `Page ${i + 1} of ${list.length}`);
  }
  await pdf.loadingTask.destroy();
  return out;
}

let ocrWorkerPromise;
async function getOcrWorker(onLog) {
  if (!ocrWorkerPromise) {
    ocrWorkerPromise = (async () => {
      const { createWorker } = await import('tesseract.js');
      const base = chrome.runtime.getURL('vendor/tesseract/');
      return createWorker('eng', 1, {
        workerPath: base + 'worker.min.js',
        corePath: base + 'core/',
        langPath: base + 'lang',
        workerBlobURL: false,
        cacheMethod: 'none',
        gzip: true,
        logger: (m) => onLog?.(m),
      });
    })();
  }
  return ocrWorkerPromise;
}

const setHorizontalScaling = (pct) => PDFOperator.of('Tz', [PDFNumber.of(pct)]);
const WINANSI = /[^\x20-\x7e -ÿ‘’“”–—•…€]/g;

/**
 * Make a PDF searchable: keep every page exactly as it is and lay an invisible
 * text layer (recognised by Tesseract) on top of pages that have no text.
 */
export async function ocrPdf(bytes, { skipPagesWithText = true, dpi = 200 } = {}, onProgress) {
  const pdf = await loadPdf(bytes.slice()).promise;
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const fontKey = 'OfflinePdfOcrF';
  const worker = await getOcrWorker();
  const pages = doc.getPages();
  let ocred = 0, words = 0;
  for (let i = 0; i < pdf.numPages; i++) {
    onProgress?.(i / pdf.numPages, `Reading page ${i + 1} of ${pdf.numPages}`);
    const pjPage = await pdf.getPage(i + 1);
    if (skipPagesWithText) {
      const tc = await pjPage.getTextContent();
      if (tc.items.map((t) => t.str).join('').trim().length > 20) continue;
    }
    const { canvas, viewport } = await renderPage(pdf, i + 1, dpi / 72);
    const { data } = await worker.recognize(canvas, {}, { blocks: true });
    canvas.width = canvas.height = 0;
    const page = pages[i];
    // register font in the page resources under our own key
    const fontRef = font.ref;
    const resources = page.node.Resources() || doc.context.obj({});
    let fonts = resources.lookup(PDFName.of('Font'));
    if (!fonts) { fonts = doc.context.obj({}); resources.set(PDFName.of('Font'), fonts); }
    fonts.set(PDFName.of(fontKey), fontRef);
    page.node.set(PDFName.of('Resources'), resources);

    const opsList = [pushGraphicsState(), beginText(), setTextRenderingMode(TextRenderingMode.Invisible)];
    for (const block of data.blocks || []) for (const para of block.paragraphs) for (const line of para.lines) for (const w of line.words) {
      const text = w.text.replace(WINANSI, '?').trim();
      if (!text || w.confidence < 30) continue;
      const { x0, y0, x1, y1 } = w.bbox;
      const [ax, ay] = viewport.convertToPdfPoint(x0, y1); // bottom-left in PDF space
      const [bx, by] = viewport.convertToPdfPoint(x1, y0); // top-right
      const left = Math.min(ax, bx), bottom = Math.min(ay, by), width = Math.abs(bx - ax), height = Math.abs(by - ay);
      if (width < 1 || height < 1) continue;
      const size = height;
      const natural = font.widthOfTextAtSize(text, size);
      opsList.push(setFontAndSize(fontKey, size), setHorizontalScaling(Math.max(10, Math.min(500, (width / natural) * 100))), setCharacterSpacing(0), setTextMatrix(1, 0, 0, 1, left, bottom + height * 0.2), showText(font.encodeText(text + ' ')));
      words++;
    }
    opsList.push(endText(), popGraphicsState());
    page.pushOperators(...opsList);
    ocred++;
  }
  onProgress?.(1, 'Writing file');
  await pdf.loadingTask.destroy();
  return { bytes: await doc.save({ useObjectStreams: true }), pagesProcessed: ocred, words };
}

/**
 * True redaction. Each page with redaction boxes is rendered to an image with the boxes burned in
 * and replaces the original page, so the text, vectors and images underneath are gone from the file.
 * redactions: Map(pageIndex -> [{ x, y, w, h }] as fractions of the displayed page)
 */
export async function applyRedactions(bytes, redactions, { dpi = 200 } = {}, onProgress) {
  const pdf = await loadPdf(bytes.slice()).promise;
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const entries = [...redactions.entries()].filter(([, r]) => r.length);
  let n = 0;
  for (const [pi, rects] of entries) {
    const { canvas, viewport } = await renderPage(pdf, pi + 1, dpi / 72);
    const g = canvas.getContext('2d');
    g.fillStyle = '#000';
    for (const r of rects) g.fillRect(r.x * canvas.width - 1, r.y * canvas.height - 1, r.w * canvas.width + 2, r.h * canvas.height + 2);
    const png = new Uint8Array(await (await canvasToBlob(canvas, 'image/png')).arrayBuffer());
    canvas.width = canvas.height = 0;
    const img = await doc.embedPng(png);
    const w = viewport.width / (dpi / 72), h = viewport.height / (dpi / 72);
    doc.removePage(pi);
    const np = doc.insertPage(pi, [w, h]);
    np.drawImage(img, { x: 0, y: 0, width: w, height: h });
    onProgress?.(++n / entries.length, `Redacting page ${pi + 1}`);
  }
  await pdf.loadingTask.destroy();
  // Rebuild into a fresh file so only reachable objects are written: the replaced pages'
  // original content streams, fonts and images do not survive anywhere in the output.
  const clean = await PDFDocument.create();
  const copied = await clean.copyPages(doc, doc.getPageIndices());
  copied.forEach((p) => clean.addPage(p));
  clean.setProducer('Offline PDF Editor'); clean.setCreator('Offline PDF Editor');
  return clean.save({ useObjectStreams: true });
}

/**
 * Extract every embedded image (decoded by pdf.js, so any colour space or filter works).
 * Returns [{ name, bytes }] as PNG files, de-duplicated across pages.
 */
export async function extractImages(bytes, { minSize = 16 } = {}, onProgress) {
  const pdf = await loadPdf(bytes.slice()).promise;
  const { OPS, ImageKind } = pdfjsLib;
  const seen = new Set();
  const out = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const ops = await page.getOperatorList();
    for (let k = 0; k < ops.fnArray.length; k++) {
      const fn = ops.fnArray[k];
      let img;
      if (fn === OPS.paintImageXObject || fn === OPS.paintImageXObjectRepeat) {
        const id = ops.argsArray[k][0];
        if (seen.has(id)) continue;
        seen.add(id);
        const objs = id.startsWith('g_') ? page.commonObjs : page.objs;
        img = await new Promise((r) => { try { objs.get(id, r); } catch { r(null); } });
      } else if (fn === OPS.paintInlineImageXObject) img = ops.argsArray[k][0];
      else continue;
      if (!img || img.width < minSize || img.height < minSize) continue;
      const c = document.createElement('canvas');
      c.width = img.width; c.height = img.height;
      const g = c.getContext('2d');
      if (img.bitmap) g.drawImage(img.bitmap, 0, 0);
      else if (img.data) {
        const id = g.createImageData(img.width, img.height), d = id.data, s = img.data;
        if (img.kind === ImageKind.RGBA_32BPP) d.set(s.subarray(0, d.length));
        else if (img.kind === ImageKind.RGB_24BPP) for (let i = 0, j = 0; i < d.length; i += 4, j += 3) { d[i] = s[j]; d[i + 1] = s[j + 1]; d[i + 2] = s[j + 2]; d[i + 3] = 255; }
        else if (img.kind === ImageKind.GRAYSCALE_1BPP) {
          const rowBytes = (img.width + 7) >> 3;
          for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) { const v = (s[y * rowBytes + (x >> 3)] >> (7 - (x & 7))) & 1 ? 255 : 0; const o = (y * img.width + x) * 4; d[o] = d[o + 1] = d[o + 2] = v; d[o + 3] = 255; }
        } else continue;
        g.putImageData(id, 0, 0);
      } else continue;
      const blob = await canvasToBlob(c, 'image/png');
      out.push({ name: `page${String(p).padStart(3, '0')}-image${String(out.length + 1).padStart(3, '0')}-${img.width}x${img.height}.png`, bytes: new Uint8Array(await blob.arrayBuffer()), page: p, width: img.width, height: img.height });
      c.width = c.height = 0;
    }
    page.cleanup();
    onProgress?.(p / pdf.numPages, `Page ${p} of ${pdf.numPages}`);
  }
  await pdf.loadingTask.destroy();
  return out;
}
