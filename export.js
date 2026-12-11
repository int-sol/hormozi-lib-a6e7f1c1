// Text export: pulls transcript text out of the passage shards (d/p/N.bin) for a list of items, drops the repeated ads,
// and splits the result into parts. No DOM in here, so Node can import it too.
//   item: { vi: video index, st, en: seconds (a whole video is 0 to Infinity), head: (n, total) => header text }
//   ads:  { videoId: [[start, end], ...] } seconds to drop (d/ads.json)
import { tokens } from "./tok.js?v=mxisw21n";
import { fmtTime, gunzipIfNeeded } from "./engine.js?v=mxisw21n";

export const LIMIT = 150000;          // words in one part, at most
export const PREFACE_WORDS = 80;      // room kept for a part's opening lines
export const STAMP_EVERY = 30;        // seconds between inline timestamps
export const PARA_WORDS = 140;        // paragraph length when there are no timestamps
const MAX_LINE = 7;                   // seconds one caption line can stretch over (a gap left by a removed ad is not spread over the words before it)
const PAD_START = 0.2, PAD_END = 0.1; // a cut takes the words whose start time is in [start - 0.2, end - 0.1)

export function countWords(s) {
  let n = 0, inWord = false;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 32 || c === 10 || c === 13 || c === 9 || c === 160) inWord = false;
    else if (!inWord) { inWord = true; n++; }
  }
  return n;
}

// Time of word number tok in a passage. p.m holds the caption lines as [token offset, tenths of a second] pairs and an end marker.
// limit: the time the next passage begins. Caption lines overlap, so the last words of a passage can be timed past it; they are held back.
export function wordTime(p, tok, limit = Infinity) {
  const m = p.m; if (!m || m.length < 4) return p.start;
  let k = 0;
  while (k + 2 < m.length - 2 && m[k + 2] <= tok) k += 2;
  const a = m[k], ta = m[k + 1], b = m[k + 2], tb = m[k + 3];
  const f = b > a ? Math.min(1, Math.max(0, (tok - a) / (b - a))) : 0;
  const span = Math.min(tb - ta, MAX_LINE * 10);
  return Math.min(p.start + (ta + (tb > ta ? span * f : 0)) / 10, limit);
}
const inCut = (cuts, t) => { for (const c of cuts) if (t >= c[0] - PAD_START && t < c[1] - PAD_END) return true; return false; };
const nearCut = (cuts, t0, t1) => { for (const c of cuts) if (t1 >= c[0] - PAD_START && t0 < c[1]) return true; return false; };

// passages: [{start, text, m}] of one video, in order. ranges: [{st, en}]. cuts: [[a, b]] or undefined.
// Returns, per range, a list of [time of the first word, text] chunks. A word belongs to a range when its start time is
// in [st, en). Words inside a cut are dropped.
export function sliceVideo(passages, ranges, cuts) {
  const cu = cuts && cuts.length ? cuts : null;
  const out = ranges.map(() => []);
  for (let pi = 0; pi < passages.length; pi++) {
    const p = passages[pi], tk = tokens(p.text), n = tk.length;
    if (!n) continue;
    const nx = passages[pi + 1], limit = nx ? nx.start + ((nx.m && nx.m[1]) || 0) / 10 - 0.01 : Infinity;
    const t0 = wordTime(p, 0, limit), t1 = wordTime(p, n - 1, limit);
    let cand = [];
    for (let r = 0; r < ranges.length; r++) if (ranges[r].st <= t1 && ranges[r].en > t0) cand.push(r);
    if (!cand.length) continue;
    if (!cu || !nearCut(cu, t0, t1)) {
      const whole = cand.filter((r) => ranges[r].st <= t0 && t1 < ranges[r].en);
      for (const r of whole) out[r].push([t0, p.text]);
      if (whole.length === cand.length) continue;
      cand = cand.filter((r) => !whole.includes(r));
    }
    const times = tk.map((_, i) => wordTime(p, i, limit));
    for (const r of cand) {
      const { st, en } = ranges[r];
      const ok = (j) => times[j] >= st && times[j] < en && !(cu && inCut(cu, times[j]));
      let i = 0;
      while (i < n) {
        if (!ok(i)) { i++; continue; }
        let j = i; while (j + 1 < n && ok(j + 1)) j++;
        const text = p.text.slice(tk[i].s, j + 1 < n ? tk[j + 1].s : p.text.length).trim();
        if (text) out[r].push([times[i], text]);
        i = j + 1;
      }
    }
  }
  return out;
}

async function pool(list, size, fn) {
  let k = 0;
  const run = async () => { while (k < list.length) { const x = list[k++]; await fn(x); } };
  await Promise.all(Array.from({ length: Math.min(size, list.length) }, run));
}
async function fetchShard(eng, n) {
  let err;
  for (let a = 0; a < 3; a++) {
    try {
      const buf = await eng.fetchBuf(eng.base + "d/p/" + n + ".bin?v=" + eng.core.v);
      return JSON.parse(new TextDecoder().decode(await gunzipIfNeeded(buf)));
    } catch (e) { err = e; await new Promise((r) => setTimeout(r, 400 * (a + 1))); }
  }
  throw err;
}

// Calls fn(vi, passages) for each video in index order. Only the shards of the current batch stay in memory.
export async function forEachVideo(eng, vis, fn, { onProgress, isCancelled, batch = 24 } = {}) {
  const PS = eng.core.PS, fp = eng.fp, nP = eng.core.nP;
  const sorted = [...new Set(vis)].sort((a, b) => a - b);
  const span = (vi) => [fp[vi], (vi + 1 < fp.length ? fp[vi + 1] : nP) - 1];
  let kept = new Map();
  for (let i = 0; i < sorted.length; i += batch) {
    if (isCancelled && isCancelled()) throw new Error("cancelled");
    const group = sorted.slice(i, i + batch);
    const need = new Set();
    for (const vi of group) { const [a, b] = span(vi); for (let s = Math.floor(a / PS); s <= Math.floor(b / PS); s++) need.add(s); }
    const have = new Map();
    for (const s of need) if (kept.has(s)) have.set(s, kept.get(s));
    await pool([...need].filter((s) => !have.has(s)), 8, async (s) => { have.set(s, await fetchShard(eng, s)); });
    for (const vi of group) {
      const [a, b] = span(vi), ps = [];
      for (let pid = a; pid <= b; pid++) { const s = have.get(Math.floor(pid / PS)), k = pid % PS; ps.push({ start: s.t[k], text: s.x[k], m: s.m ? s.m[k] : null }); }
      await fn(vi, ps);
    }
    kept = have;
    if (onProgress) onProgress(Math.min(sorted.length, i + group.length), sorted.length);
    await new Promise((r) => setTimeout(r, 0));
  }
}

// bodies[i] = chunks of items[i]
export async function loadBodies(eng, items, ads, opts) {
  const byVi = new Map();
  items.forEach((it, i) => { let a = byVi.get(it.vi); if (!a) byVi.set(it.vi, (a = [])); a.push(i); });
  const bodies = new Array(items.length);
  await forEachVideo(eng, [...byVi.keys()], async (vi, ps) => {
    const idx = byVi.get(vi);
    const res = sliceVideo(ps, idx.map((i) => ({ st: items[i].st, en: items[i].en })), ads[eng.videos[vi][0]]);
    idx.forEach((i, k) => { bodies[i] = res[k]; });
  }, opts);
  return bodies;
}

export function renderBody(chunks, stamps) {
  if (!chunks.length) return "(no transcript text here)";
  if (stamps) {
    const lines = []; let last = -1e9;
    for (const [t, text] of chunks) {
      if (t - last >= STAMP_EVERY) { lines.push("[" + fmtTime(t) + "] " + text); last = t; }
      else lines[lines.length - 1] += " " + text;
    }
    return lines.join("\n");
  }
  const paras = []; let cur = [], n = 0;
  for (const [, text] of chunks) { cur.push(text); n += countWords(text); if (n >= PARA_WORDS) { paras.push(cur.join(" ")); cur = []; n = 0; } }
  if (cur.length) paras.push(cur.join(" "));
  return paras.join("\n\n");
}
export const renderItem = (head, chunks, stamps) => head + "\n\n" + renderBody(chunks, stamps) + "\n";

// counts: words per rendered item. Returns [[from, to)] index ranges, each part within the limit, breaking only between items.
export function planParts(counts, limit = LIMIT, preface = PREFACE_WORDS) {
  const total = counts.reduce((a, b) => a + b, 0);
  if (total + preface <= limit) return [[0, counts.length]];
  const cap = limit - preface, parts = [];
  let from = 0, sum = 0;
  for (let i = 0; i < counts.length; i++) {
    if (i > from && sum + counts[i] > cap) { parts.push([from, i]); from = i; sum = 0; }
    sum += counts[i];
  }
  parts.push([from, counts.length]);
  return parts;
}

// Large lists render in slices so the page stays responsive.
export async function renderAll(heads, bodies, stamps, onTick) {
  const out = new Array(heads.length);
  for (let i = 0; i < heads.length; i++) {
    out[i] = renderItem(heads[i], bodies[i], stamps);
    if (i % 400 === 399) { if (onTick) onTick(i / heads.length); await new Promise((r) => setTimeout(r, 0)); }
  }
  return out;
}
