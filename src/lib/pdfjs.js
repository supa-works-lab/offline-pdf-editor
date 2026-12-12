// pdf.js configured to load every resource from inside the extension.
import * as pdfjsLib from 'pdfjs-dist';
globalThis.pdfjsLib = pdfjsLib; // pdf_viewer.mjs reads it from the global scope

const base = chrome.runtime.getURL('vendor/pdfjs/');
pdfjsLib.GlobalWorkerOptions.workerSrc = base + 'pdf.worker.min.mjs';

export { pdfjsLib };

export function loadPdf(data, extra = {}) {
  return pdfjsLib.getDocument({
    data,
    cMapUrl: base + 'cmaps/',
    cMapPacked: true,
    standardFontDataUrl: base + 'standard_fonts/',
    wasmUrl: base + 'wasm/',
    iccUrl: base + 'iccs/',
    isEvalSupported: false,
    enableXfa: true,
    ...extra,
  });
}

/** Render a page to a canvas at the given scale. Returns { canvas, viewport }. */
export async function renderPage(pdf, pageNumber, scale, { background = 'white', annotationMode } = {}) {
  const page = await pdf.getPage(pageNumber);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: ctx, viewport, annotationMode: annotationMode ?? pdfjsLib.AnnotationMode.ENABLE }).promise;
  return { canvas, viewport, page };
}

export const canvasToBlob = (canvas, type = 'image/png', quality) => new Promise((r) => canvas.toBlob(r, type, quality));
