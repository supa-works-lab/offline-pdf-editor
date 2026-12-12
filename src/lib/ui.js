export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];

export function toast(msg, kind = 'info', ms = 3500) {
  let box = $('#toasts');
  if (!box) { box = document.createElement('div'); box.id = 'toasts'; document.body.append(box); }
  const t = document.createElement('div');
  t.className = 'toast ' + kind;
  t.textContent = msg;
  box.append(t);
  setTimeout(() => t.remove(), ms);
}

export function downloadBlob(data, filename, type = 'application/pdf') {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function baseName(name) { return String(name || 'document').replace(/\.pdf$/i, ''); }

export function fmtBytes(n) {
  if (n < 1024) return n + ' B';
  if (n < 1024 ** 2) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1024 ** 2).toFixed(1) + ' MB';
}

/** Turn an element into a drop zone + file picker. onFiles receives File[] */
export function dropZone(el, { accept = '.pdf,application/pdf', multiple = true, onFiles }) {
  const input = document.createElement('input');
  input.type = 'file'; input.accept = accept; input.multiple = multiple; input.hidden = true;
  el.append(input);
  el.addEventListener('click', (e) => { if (e.target === el || e.target.closest('.dz-hint')) input.click(); });
  input.addEventListener('change', () => { if (input.files.length) onFiles([...input.files]); input.value = ''; });
  el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('over'); });
  el.addEventListener('dragleave', () => el.classList.remove('over'));
  el.addEventListener('drop', (e) => { e.preventDefault(); el.classList.remove('over'); const f = [...e.dataTransfer.files]; if (f.length) onFiles(multiple ? f : [f[0]]); });
  return input;
}

export function progress(el) {
  return {
    set(frac, label = '') { el.hidden = false; el.querySelector('.bar').style.width = Math.round(frac * 100) + '%'; el.querySelector('.label').textContent = label; },
    done() { el.hidden = true; },
  };
}

/** Parse "1-3, 5, 8-" into zero-based page indices (in order, may repeat) */
export function parseRanges(str, pageCount) {
  const out = [];
  for (const part of String(str).split(',').map((s) => s.trim()).filter(Boolean)) {
    const m = part.match(/^(\d*)\s*-\s*(\d*)$/);
    if (m) {
      const a = m[1] ? +m[1] : 1, b = m[2] ? +m[2] : pageCount;
      if (a < 1 || b > pageCount || a > b) throw new Error(`Range "${part}" is outside 1-${pageCount}`);
      for (let i = a; i <= b; i++) out.push(i - 1);
    } else if (/^\d+$/.test(part)) {
      const n = +part;
      if (n < 1 || n > pageCount) throw new Error(`Page ${n} is outside 1-${pageCount}`);
      out.push(n - 1);
    } else throw new Error(`Could not read "${part}"`);
  }
  return out;
}
