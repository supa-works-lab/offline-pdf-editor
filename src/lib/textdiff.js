// Word-level comparison of two documents, for the Compare tool.
// Two passes keep it fast on long files: lines are matched first (Myers diff), then words are
// diffed only inside the runs of lines that changed. A reflowed paragraph therefore still yields
// a precise word diff, and identical pages cost almost nothing.

/**
 * Myers' O(ND) diff. Returns ops: [{ op: 'eq'|'del'|'ins', a, b }] where a/b index into A/B.
 * When the two sequences differ in more than maxD places, gives up and returns
 * "delete all, insert all" (the caller still shows every change, just less precisely).
 */
export function myers(A, B, eq = (x, y) => x === y, maxD = 4000) {
  const N = A.length, M = B.length;
  // trim common prefix and suffix: most comparisons are mostly equal
  let pre = 0; while (pre < N && pre < M && eq(A[pre], B[pre])) pre++;
  let suf = 0; while (suf < N - pre && suf < M - pre && eq(A[N - 1 - suf], B[M - 1 - suf])) suf++;
  const ops = [];
  for (let i = 0; i < pre; i++) ops.push({ op: 'eq', a: i, b: i });
  const a0 = pre, b0 = pre, n = N - pre - suf, m = M - pre - suf;
  const mid = core(n, m, (x, y) => eq(A[a0 + x], B[b0 + y]), maxD);
  if (mid) for (const o of mid) ops.push({ op: o.op, a: o.a + a0, b: o.b + b0 });
  else {
    for (let i = 0; i < n; i++) ops.push({ op: 'del', a: a0 + i, b: b0 });
    for (let j = 0; j < m; j++) ops.push({ op: 'ins', a: a0 + n, b: b0 + j });
  }
  for (let i = 0; i < suf; i++) ops.push({ op: 'eq', a: N - suf + i, b: M - suf + i });
  return ops;
}

function core(n, m, eq, maxD) {
  if (!n && !m) return [];
  if (!n) return [...Array(m).keys()].map((j) => ({ op: 'ins', a: 0, b: j }));
  if (!m) return [...Array(n).keys()].map((i) => ({ op: 'del', a: i, b: 0 }));
  const max = Math.min(n + m, maxD), off = max + 1;
  const trace = [];
  let v = new Int32Array(2 * max + 3);
  let found = -1;
  for (let d = 0; d <= max; d++) {
    const nv = v.slice();
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && eq(x, y)) { x++; y++; }
      nv[off + k] = x;
      if (x >= n && y >= m) { found = d; break; }
    }
    trace.push(v); v = nv;
    if (found >= 0) break;
  }
  if (found < 0) return null;
  // walk back through the saved frontiers
  const ops = [];
  let x = n, y = m;
  for (let d = found; d > 0; d--) {
    const pv = trace[d], k = x - y;
    const down = k === -d || (k !== d && pv[off + k - 1] < pv[off + k + 1]);
    const pk = down ? k + 1 : k - 1, px = pv[off + pk], py = px - pk;
    while (x > px + (down ? 0 : 1) && y > py + (down ? 1 : 0)) { x--; y--; ops.push({ op: 'eq', a: x, b: y }); }
    if (down) { y--; ops.push({ op: 'ins', a: x, b: y }); } else { x--; ops.push({ op: 'del', a: x, b: y }); }
  }
  while (x > 0 && y > 0) { x--; y--; ops.push({ op: 'eq', a: x, b: y }); }
  return ops.reverse();
}

const norm = (t) => t.normalize('NFKC').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[‐-―]/g, '-');

/**
 * pagesA / pagesB: per page, an array of words { text, page, line, box }. `line` groups words
 * of one visual line (any id unique within the page).
 * Returns { changes: [{ id, removed: [word], added: [word] }], stats: { added, removed } }.
 * Every changed word also gets `w.change = id` and `w.kind = 'removed' | 'added'`.
 */
export function diffDocs(pagesA, pagesB, { ignoreCase = false } = {}) {
  const key = (t) => (ignoreCase ? norm(t).toLowerCase() : norm(t));
  const lines = (pages) => {
    const out = [];
    for (const words of pages) {
      let cur = null;
      for (const w of words) {
        if (!cur || cur.id !== w.line || cur.page !== w.page) out.push((cur = { id: w.line, page: w.page, words: [] }));
        cur.words.push(w);
      }
    }
    for (const l of out) l.key = l.words.map((w) => key(w.text)).join(' ');
    return out;
  };
  const LA = lines(pagesA), LB = lines(pagesB);
  const lineOps = myers(LA.map((l) => l.key), LB.map((l) => l.key));
  // sequence of word-level ops, in reading order
  const seq = [];
  let delL = [], insL = [];
  const flush = () => {
    if (!delL.length && !insL.length) return;
    const wa = delL.flatMap((l) => l.words), wb = insL.flatMap((l) => l.words);
    for (const o of myers(wa.map((w) => key(w.text)), wb.map((w) => key(w.text)))) {
      if (o.op === 'eq') seq.push({ op: 'eq' });
      else if (o.op === 'del') seq.push({ op: 'del', w: wa[o.a] });
      else seq.push({ op: 'ins', w: wb[o.b] });
    }
    delL = []; insL = [];
  };
  for (const o of lineOps) {
    if (o.op === 'eq') { flush(); seq.push({ op: 'eq' }); }
    else if (o.op === 'del') delL.push(LA[o.a]);
    else insL.push(LB[o.b]);
  }
  flush();
  const changes = [];
  let cur = null;
  for (const s of seq) {
    if (s.op === 'eq') { cur = null; continue; }
    if (!cur) changes.push((cur = { id: changes.length, removed: [], added: [] }));
    s.w.change = cur.id;
    if (s.op === 'del') { s.w.kind = 'removed'; cur.removed.push(s.w); } else { s.w.kind = 'added'; cur.added.push(s.w); }
  }
  return { changes, stats: { added: changes.reduce((n, c) => n + c.added.length, 0), removed: changes.reduce((n, c) => n + c.removed.length, 0) } };
}

/**
 * Words of a pdf.js page with boxes in viewport fractions (origin top-left), grouped into lines.
 * textContent from page.getTextContent(), viewport from page.getViewport({ scale: 1 }).
 */
export function wordsFromTextContent(textContent, viewport, page) {
  const words = [];
  let line = 0, lastY = null, lastX = null;
  for (const it of textContent.items) {
    if (!it.str) { if (it.hasEOL) lastY = null; continue; }
    const [a, b, , , e, f] = it.transform;
    const fs = Math.hypot(a, b) || it.height || 10;
    const [x0, y0] = viewport.convertToViewportPoint(e, f);
    const ux = Math.abs(a) >= Math.abs(b) ? Math.sign(a || 1) : 0; // horizontal text only for box maths
    // new line when the baseline moves or the text jumps backwards
    if (lastY === null || Math.abs(y0 - lastY) > fs * 0.5 || (lastX !== null && x0 < lastX - fs)) line++;
    lastY = y0; lastX = x0 + it.width;
    const str = it.str, len = str.length || 1, cw = it.width / len;
    for (const m of str.matchAll(/\S+/g)) {
      const x = x0 + ux * m.index * cw, w = m[0].length * cw;
      words.push({ text: m[0], page, line, box: [x / viewport.width, (y0 - fs * 0.85) / viewport.height, w / viewport.width, (fs * 1.1) / viewport.height] });
    }
    if (it.hasEOL) lastY = null;
  }
  return words;
}
