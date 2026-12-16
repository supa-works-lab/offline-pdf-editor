// Where a stamp goes on the displayed page. Shared by the PDF worker (real stamps) and the
// viewer (live preview), so the preview matches the result. No PDF library imports here.

export const CAP = 0.72; // cap height of Helvetica as a fraction of the font size

/**
 * W, H: displayed page size (pt). it: { pos, size ('auto' or pt), angle }. measure(text, size, bold) -> width.
 * Returns { dx, dy, angle, size } where (dx, dy) is the start of the baseline, origin bottom-left.
 */
export function placeText(W, H, it, text, measure, margin = 36) {
  const bold = !!it.bold;
  const angle = it.pos === 'c' ? +it.angle || 0 : 0;
  let size = +it.size || 12;
  if (it.size === 'auto') {
    // fill about 80% of the room along the text direction, without getting absurdly tall
    const a = (angle * Math.PI) / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
    const room = Math.min(c > 1e-6 ? W / c : Infinity, s > 1e-6 ? H / s : Infinity) * 0.8;
    size = Math.min(room / Math.max(1e-6, measure(text, 1, bold)), Math.min(W, H) * 0.3);
  }
  const w = measure(text, size, bold), capH = size * CAP;
  let dx, dy;
  if (it.pos === 'c') {
    const a = (angle * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);
    // start of the baseline so that the text box's centre lands on the page centre
    dx = W / 2 - (cos * w / 2 - sin * capH / 2);
    dy = H / 2 - (sin * w / 2 + cos * capH / 2);
  } else {
    const col = it.pos[1], row = it.pos[0];
    dx = col === 'l' ? margin : col === 'r' ? W - margin - w : (W - w) / 2;
    dy = row === 't' ? H - margin - capH : margin;
  }
  return { dx, dy, angle, size };
}

/** Replace {page}, {total}, {date}, {file}, {bates} in a template. */
export function expandTemplate(tpl, v) {
  return String(tpl).replace(/\{(page|total|date|file|bates)\}/gi, (_, k) => String(v[k.toLowerCase()] ?? ''));
}

/** Values for the k-th stamped page (k from 0) out of n. */
export function stampVars(spec, k, n) {
  const start = Number.isFinite(+spec.start) ? +spec.start : 1, b = spec.bates;
  return {
    page: start + k, total: start + n - 1, date: spec.date ?? '', file: spec.file ?? '',
    bates: b ? `${b.prefix ?? ''}${String((+b.start || 1) + k).padStart(+b.digits || 6, '0')}${b.suffix ?? ''}` : '',
  };
}
