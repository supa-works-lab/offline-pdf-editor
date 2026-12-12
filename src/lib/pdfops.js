// Main-thread client for the PDF worker (pdf-lib + MuPDF).
let worker, seq = 0;
const pending = new Map();
function getWorker() {
  if (!worker) {
    worker = new Worker(chrome.runtime.getURL('pdfops.worker.js'), { type: 'module' });
    worker.onmessage = (e) => {
      const { id, result, error, code, progress, label } = e.data;
      const p = pending.get(id);
      if (!p) return;
      if (progress !== undefined) return p.onProgress?.(progress, label);
      pending.delete(id);
      error ? p.reject(Object.assign(new Error(error), { code })) : p.resolve(result);
    };
  }
  return worker;
}
export function runOp(op, args, onProgress) {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress });
    getWorker().postMessage({ id, op, args });
  });
}
