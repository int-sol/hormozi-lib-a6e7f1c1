// Search engine. Runs in the browser and in Node (for tests). No server involved:
// it fetches only the small index files a query needs from static hosting.
import { tokens, termShard } from "./tok.js?v=mxiztuab";

const EMPTY = new Int32Array(0);
const MAX_CLAUSES = 8, MAX_PHRASE = 14;

export async function gunzipIfNeeded(buf) {
  const u = new Uint8Array(buf);
  if (u[0] === 0x1f && u[1] === 0x8b) {
    const stream = new Blob([u]).stream().pipeThrough(new DecompressionStream("gzip"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  return u;
}

export function fmtTime(sec) {
  sec = Math.max(0, Math.floor(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  const two = (n) => String(n).padStart(2, "0");
  return h ? h + ":" + two(m) + ":" + two(s) : m + ":" + two(s);
}

// Link that opens the video on YouTube, 2 seconds before the given moment.
export const LEAD = 2;
export function clipStart(sec, lead = LEAD) { return Math.max(0, Math.floor(sec) - lead); }
export function clipUrl(id, sec, lead = LEAD) {
  return "https://youtu.be/" + encodeURIComponent(id) + "?t=" + clipStart(sec, lead);
}

// Time in seconds of word number tok inside a passage. p.m holds the caption lines as
// [token offset, tenths of a second after the passage start] pairs, ending with an end marker.
export function tokenTime(p, tok) {
  const m = p.m; if (!m || m.length < 4) return p.start;
  let k = 0;
  while (k + 2 < m.length - 2 && m[k + 2] <= tok) k += 2;
  const a = m[k], ta = m[k + 1], b = m[k + 2], tb = m[k + 3];
  const f = b > a ? Math.min(1, Math.max(0, (tok - a) / (b - a))) : 0;
  return p.start + (ta + (tb > ta ? (tb - ta) * f : 0)) / 10;
}

// "no money" -> two separate words.  "\"no money\"" -> one phrase.  grand-slam -> phrase.
export function parseQuery(q, aliases = {}) {
  const clauses = [];
  const re = /["\u201c\u201d]([^"\u201c\u201d]*)(?:["\u201c\u201d]|$)|([^"\u201c\u201d\s]+)/g;
  let m;
  while ((m = re.exec(q)) && clauses.length < MAX_CLAUSES) {
    const quoted = m[1] !== undefined;
    let toks = tokens(quoted ? m[1] : m[2]).map((x) => x.t);
    if (!toks.length) continue;
    toks = toks.slice(0, MAX_PHRASE);
    clauses.push({
      phrase: toks.length > 1,
      label: toks.join(" "),
      pos: toks.map((t) => [t, ...(aliases[t] || []).filter((a) => a !== t)]),
    });
  }
  return clauses;
}

function union(arrs) {
  if (arrs.length === 1) return arrs[0];
  let n = 0; for (const a of arrs) n += a.length;
  const all = new Int32Array(n); let o = 0;
  for (const a of arrs) { all.set(a, o); o += a.length; }
  all.sort();
  let w = 0;
  for (let i = 0; i < all.length; i++) if (i === 0 || all[i] !== all[i - 1]) all[w++] = all[i];
  return all.subarray(0, w);
}
function has(arr, key) {
  let lo = 0, hi = arr.length - 1;
  while (lo <= hi) { const mid = (lo + hi) >> 1, v = arr[mid]; if (v === key) return true; if (v < key) lo = mid + 1; else hi = mid - 1; }
  return false;
}

export class Engine {
  constructor(base, fetchBuf) {
    this.base = base;
    this.fetchBuf = fetchBuf;
    this.cache = new Map();
    this.stats = { bytes: 0, requests: 0, files: [] };
    this.core = null;
  }
  async bin(rel, fresh) {
    const key = rel;
    if (this.cache.has(key)) return this.cache.get(key);
    const p = (async () => {
      const url = this.base + rel + (this.core ? "?v=" + this.core.v : "");
      const buf = await this.fetchBuf(url, fresh);
      this.stats.bytes += buf.byteLength; this.stats.requests++; this.stats.files.push([rel, buf.byteLength]);
      return gunzipIfNeeded(buf);
    })();
    p.catch(() => this.cache.delete(key));
    this.cache.set(key, p);
    return p;
  }
  async json(rel) {
    const key = "json:" + rel;
    if (!this.cache.has(key)) this.cache.set(key, this.bin(rel).then((u) => JSON.parse(new TextDecoder().decode(u))));
    return this.cache.get(key);
  }
  async init() {
    this.core = JSON.parse(new TextDecoder().decode(await this.bin("d/core.bin", true)));
    this.big = new Set(this.core.big);
    this.fp = this.core.fp;
    this.videos = this.core.videos;
    return this.core;
  }
  videoOf(pid) {
    const fp = this.fp; let lo = 0, hi = fp.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (fp[mid] <= pid) lo = mid; else hi = mid - 1; }
    return lo;
  }
  async termFile(term) {
    const rel = this.big.has(term) ? "d/t/" + term + ".bin" : "d/h/" + termShard(term, this.core.S) + ".bin";
    const key = "parsed:" + rel;
    if (!this.cache.has(key)) {
      this.cache.set(key, this.bin(rel).then((u) => {
        let p = 0;
        const rv = () => { let r = 0, m = 1, b; do { b = u[p++]; r += (b & 127) * m; m *= 128; } while (b & 128); return r; };
        const list = () => { const n = rv(); const a = new Int32Array(n); let prev = 0; for (let i = 0; i < n; i++) { prev += rv(); a[i] = prev; } return a; };
        const out = new Map();
        const nt = rv();
        for (let i = 0; i < nt; i++) {
          const len = rv(); const term = String.fromCharCode(...u.subarray(p, p + len)); p += len;
          out.set(term, { main: list(), end: list() });
        }
        return out;
      }));
    }
    return (await this.cache.get(key)).get(term) || { main: EMPTY, end: EMPTY };
  }

  async evalClause(cl) {
    const lists = await Promise.all(cl.pos.map((alts) => Promise.all(alts.map((t) => this.termFile(t)))));
    const pos = lists.map((ls) => union(ls.map((x) => x.main)));
    const k = pos.length;
    const found = new Map(); // pid -> [{pid, off, len, cross}]
    const add = (pid, off, cross) => { let a = found.get(pid); if (!a) found.set(pid, (a = [])); a.push({ pid, off, len: k, cross }); };
    if (pos.some((a) => !a.length)) return { found, empty: pos.map((a) => !a.length) };
    if (k === 1) { for (const key of pos[0]) add(key >> 6, key & 63, 0); return { found }; }
    // Inside one passage
    let best = 0; for (let i = 1; i < k; i++) if (pos[i].length < pos[best].length) best = i;
    for (const key of pos[best]) {
      if ((key & 63) < best) continue;
      const s = key - best;
      if ((s & 63) + k > 64) continue;
      let ok = true;
      for (let i = 0; i < k && ok; i++) if (i !== best && !has(pos[i], s + i)) ok = false;
      if (ok) add(s >> 6, s & 63, 0);
    }
    // Across a passage boundary: first j words end passage p, the rest open passage p+1
    const ends = lists.map((ls) => union(ls.map((x) => x.end)));
    for (let j = 1; j < k; j++) {
      for (const e of ends[j - 1]) {
        const o = e & 63; if (o < j - 1) continue;
        const pid = e >> 6; if (pid + 1 >= this.core.nP || this.videoOf(pid) !== this.videoOf(pid + 1)) continue;
        const s = e - (j - 1); let ok = true;
        for (let i = 0; i < j - 1 && ok; i++) if (!has(pos[i], s + i)) ok = false;
        const n0 = (pid + 1) * 64;
        for (let i = j; i < k && ok; i++) if (!has(pos[i], n0 + (i - j))) ok = false;
        if (ok) add(pid, o - (j - 1), j);
      }
    }
    return { found };
  }

  // Returns {clauses, hits:[{pid, matches}], groups:[{vi, hits}], missing:[words], total}
  async search(q) {
    const clauses = parseQuery(q, this.core.al || {});
    if (!clauses.length) return { clauses, hits: [], groups: [], missing: [], total: 0 };
    const res = await Promise.all(clauses.map((c) => this.evalClause(c)));
    const missing = [];
    res.forEach((r, ci) => { if (r.empty) r.empty.forEach((e, i) => { if (e) missing.push(clauses[ci].pos[i][0]); }); });
    let order = res.map((r, i) => i).sort((a, b) => res[a].found.size - res[b].found.size);
    const hits = [];
    for (const pid of res[order[0]].found.keys()) {
      let ok = true;
      for (let i = 1; i < order.length && ok; i++) if (!res[order[i]].found.has(pid)) ok = false;
      if (!ok) continue;
      hits.push({ pid, matches: res.flatMap((r) => r.found.get(pid)) });
    }
    hits.sort((a, b) => a.pid - b.pid);
    const by = new Map();
    for (const h of hits) { const vi = this.videoOf(h.pid); let a = by.get(vi); if (!a) by.set(vi, (a = [])); a.push(h); }
    const groups = [...by].map(([vi, hs]) => ({ vi, hits: hs }));
    return { clauses, hits, groups, missing, total: hits.length };
  }

  async passages(pids) {
    const PS = this.core.PS, need = [...new Set(pids.map((p) => Math.floor(p / PS)))];
    const shards = await Promise.all(need.map(async (n) => [n, await this.json("d/p/" + n + ".bin")]));
    const sh = new Map(shards), out = new Map();
    for (const pid of pids) { const s = sh.get(Math.floor(pid / PS)), i = pid % PS; out.set(pid, { start: s.t[i], text: s.x[i], m: s.m ? s.m[i] : null }); }
    return out;
  }
  async segmentAt(vi, sec) {
    const GS = this.core.GS;
    const list = (await this.json("d/g/" + Math.floor(vi / GS) + ".bin"))[vi % GS] || [];
    let seg = null;
    for (const x of list) { if (x[0] <= sec + 1) seg = x; else break; }
    return seg; // [start seconds, title] or null
  }
}
