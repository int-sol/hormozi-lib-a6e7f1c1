import { Engine, fmtTime, clipUrl, clipStart, tokenTime } from "./engine.js?v=mxjunfff";
import { tokens } from "./tok.js?v=mxjunfff";
import { createQueue, attachSwipe } from "./queue.js?v=mxjunfff";
import { mountQueueSheet } from "./queue-ui.js?v=mxjunfff";
import { createDownloader, downloadIcon } from "./download.js?v=mxjunfff";
import { createFilterChips, readState, writeState, passes, facetGroups, sourceGroup, frameworkGroup, frameworkSlugs } from "./filters.js?v=mxjunfff";

// Catalog: video and clip grids sorted by YouTube views, tag listings, a tag index, video pages, transcript search.
// Every view is a URL query: ?tab=clips&sort=new&page=2&topic=sales  ?v=ID  ?p=tags  ?q=words
const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const fetchBuf = async (url, fresh) => { const r = await fetch(url, fresh ? { cache: "no-cache" } : undefined); if (!r.ok) throw new Error(r.status + " " + url); return r.arrayBuffer(); };
const eng = new Engine("", fetchBuf);
window.__engine = eng;
let engReady = null;
const engine = () => engReady || (engReady = eng.init());

const nf = new Intl.NumberFormat("en-US");
const short = (n) => { if (n >= 1e6) return (n / 1e6).toFixed(n < 1e7 ? 1 : 0).replace(/\.0$/, "") + "M"; if (n >= 1e3) return (n / 1e3).toFixed(n < 1e4 ? 1 : 0).replace(/\.0$/, "") + "K"; return String(n); };
const ago = (d) => {
  if (!d) return "";
  const t = Date.parse(d + "T00:00:00Z"); if (!t) return "";
  const days = Math.max(0, Math.floor((Date.now() - t) / 864e5));
  const u = days >= 365 ? [Math.floor(days / 365), "year"] : days >= 30 ? [Math.floor(days / 30), "month"] : days >= 7 ? [Math.floor(days / 7), "week"] : [days, "day"];
  return u[0] === 0 ? "today" : u[0] + " " + u[1] + (u[0] === 1 ? "" : "s") + " ago";
};
const thumb = (id, big) => "https://i.ytimg.com/vi/" + id + "/" + (big ? "hqdefault" : "mqdefault") + ".jpg";
const yt = (id, t) => "https://youtu.be/" + encodeURIComponent(id) + (t != null ? "?t=" + Math.max(0, Math.floor(t)) : "");
const plural = (n, w) => nf.format(n) + " " + w + (n === 1 ? "" : "s");

// ---------- data ----------
let D = null, GROUPS = [], bits = new Map();
const bitOf = (key, id) => bits.get(key + "\u0000" + id) || 0;
const dataReady = eng.bin("d/cat.json?v=mxjunfff").then((u) => {
  const j = JSON.parse(new TextDecoder().decode(u));
  const V = j.v.map((r, i) => ({ i, id: r[0], title: r[1], ct: r[2], date: r[3], dur: r[4], views: r[5], live: r[6], src: r[7] || 0, clips: [], topics: new Map(), subs: new Map() }));
  const C = j.c.map((r, i) => ({ i, vi: r[0], st: r[1], en: r[2], title: r[3], m: { topic: r[4], stage: r[5], constraint: r[6], type: r[7], format: r[8], fw: r[9], sub: r[10], src: V[r[0]].src ? 2 : 1 } }));
  for (const c of C) {
    const v = V[c.vi]; v.clips.push(c.i);
    for (let b = 0; b < j.t.length; b++) if (c.m.topic & (2 ** b)) v.topics.set(b, (v.topics.get(b) || 0) + 1);
    for (const s of c.m.sub) v.subs.set(s, (v.subs.get(s) || 0) + 1);
  }
  const subSlugs = j.s.map((s) => s[0]);
  const topics = { key: "topic", label: "Topics", chips: j.t.map(([id, name], i) => ({ id, name, bit: 2 ** i })) };
  const subs = { key: "sub", label: "Subtopics", searchable: true, chips: j.s.map(([id, name, ti], i) => ({ id, name, bit: i, topic: ti })) };
  const fw = frameworkGroup(j.fw);
  fw.chips.forEach((c, i) => { c.bit = i; });
  GROUPS = [topics, subs, ...facetGroups(), sourceGroup(), fw];
  for (const g of GROUPS) g.chips.forEach((c, i) => bits.set(g.key + "\u0000" + c.id, c.bit != null ? c.bit : 2 ** i));
  D = { fetched: j.f, V, C, byId: new Map(V.map((v) => [v.id, v])), topics: j.t, subs: j.s, subSlugs, fw: j.fw, fwSlugs: frameworkSlugs(j.fw) };
  window.__cat = D;
});
let sums = null;
let rcs = null;
const reclips = () => rcs || (rcs = eng.bin("d/rc.json?v=mxjunfff").then((u) => JSON.parse(new TextDecoder().decode(u))));
const summaries = () => sums || (sums = eng.bin("d/sum.json?v=mxjunfff").then((u) => JSON.parse(new TextDecoder().decode(u))));
const group = (key) => GROUPS.find((g) => g.key === key);
const chipOf = (key, id) => { const g = group(key); return g && g.chips.find((c) => c.id === id); };
const KEYS = () => GROUPS.map((g) => g.key);
const tagHref = (key, id) => "?" + key + "=" + encodeURIComponent(id);
const topicTag = (b) => ({ key: "topic", id: D.topics[b][0], name: D.topics[b][1] });
const subTag = (s) => ({ key: "sub", id: D.subs[s][0], name: D.subs[s][1] });
const topEntries = (m, n) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n);

// ---------- URL and navigation ----------
const params = () => new URLSearchParams(location.search);
function hrefWith(changes, base) {
  const p = new URLSearchParams(base != null ? base : location.search);
  if (!("page" in changes)) p.delete("page");
  for (const [k, v] of Object.entries(changes)) { if (v == null || v === "") p.delete(k); else p.set(k, v); }
  const s = p.toString().replace(/%2C/g, ",");
  return s ? "?" + s : location.pathname;
}
function go(href, replace) {
  const url = new URL(href, location.href);
  if (replace) history.replaceState(null, "", url.pathname + url.search); else history.pushState(null, "", url.pathname + url.search);
  render(true);
}
const navLink = (href, cls, text) => { const a = el("a", cls, text); a.href = href; a.dataset.nav = "1"; return a; };
document.addEventListener("click", (e) => {
  const a = e.target.closest && e.target.closest("a[data-nav]");
  if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  go(a.getAttribute("href"));
});
addEventListener("popstate", () => render(false));

// ---------- queue ----------
const queue = createQueue();
mountQueueSheet(queue);
function qButton(item) {
  const b = el("button", "qadd"); b.type = "button";
  b.dataset.v = item.v; b.dataset.t = String(Math.floor(item.t));
  const sync = () => { const on = queue.has(item.v, item.t); b.classList.toggle("on", on); b.setAttribute("aria-label", on ? "Remove from queue" : "Add to queue"); b.textContent = on ? "\u2713" : "+"; };
  sync(); b._sync = sync;
  b.addEventListener("click", (e) => {
    e.preventDefault(); e.stopPropagation();
    if (queue.has(item.v, item.t)) { const i = queue.items().findIndex((x) => x.v === item.v && x.t === Math.floor(item.t)); if (i >= 0) queue.remove(i); }
    else queue.add(item);
  });
  return b;
}
queue.subscribe(() => { for (const b of document.querySelectorAll(".qadd")) b._sync && b._sync(); });

// ---------- download ----------
const downloader = createDownloader({ eng, engine });
const SKIP_TAGS = new Set(["any", "none", "other"]);
const maskNames = (key, mask) => group(key).chips.filter((c) => (mask & c.bit) && !SKIP_TAGS.has(c.id)).map((c) => c.name);
const topicNames = (mask) => D.topics.filter((_, b) => mask & (2 ** b)).map((t) => t[1]);
const tagLine = (parts) => parts.filter(([, l]) => l.length).map(([k, l]) => k + ": " + l.join(", ")).join("; ");
const dateLine = (v) => v.date || "unknown";
const CHANNEL = "MoreMozi";
const dot = (...p) => p.filter(Boolean).join(" \u00b7 ");
const chanLine = (v) => (v.src ? "   Channel: " + CHANNEL : "");
function videoItem(v) {
  const top = (m, n) => topEntries(m, n).map((x) => x[0]);
  const fac = {};
  for (const key of ["stage", "constraint", "type", "format"]) {
    const cnt = new Map();
    for (const ci of v.clips) for (const c of group(key).chips) if (!SKIP_TAGS.has(c.id) && (D.C[ci].m[key] & c.bit)) cnt.set(c.name, (cnt.get(c.name) || 0) + 1);
    fac[key] = topEntries(cnt, 2).map((x) => x[0]);
  }
  const fwc = new Map();
  for (const ci of v.clips) for (const i of D.C[ci].m.fw) fwc.set(D.fw[i], (fwc.get(D.fw[i]) || 0) + 1);
  const tags = tagLine([["Topics", top(v.topics, 3).map((b) => D.topics[b][1])], ["Subtopics", top(v.subs, 5).map((s) => D.subs[s][1])], ["Stage", fac.stage], ["Constraint", fac.constraint], ["Business", fac.type], ["Format", fac.format], ["Frameworks", topEntries(fwc, 5).map((x) => x[0])]]);
  return { vi: v.i, st: 0, en: Infinity, vid: v.id, head: (n, N) => [
    "========================================", "VIDEO " + n + " of " + N + ": " + v.title, "Link: " + yt(v.id), "Uploaded: " + dateLine(v) + "   Views: " + nf.format(v.views) + "   Length: " + fmtTime(v.dur) + chanLine(v), tags ? "Tags: " + tags : "",
  ].filter(Boolean).join("\n") };
}
function clipItem(c) {
  const v = D.V[c.vi];
  const last = c.en >= v.dur;
  const m = c.m;
  const tags = tagLine([["Topics", topicNames(m.topic)], ["Subtopics", m.sub.map((s) => D.subs[s][1])], ["Stage", maskNames("stage", m.stage)], ["Constraint", maskNames("constraint", m.constraint)], ["Business", maskNames("type", m.type)], ["Format", maskNames("format", m.format)], ["Frameworks", m.fw.map((i) => D.fw[i])]]);
  return { vi: c.vi, st: c.st, en: last ? Infinity : c.en, vid: v.id, head: (n, N) => [
    "========================================", "CLIP " + n + " of " + N + ": " + c.title, "Video: " + v.title, "Link: " + yt(v.id, c.st), "Time: " + fmtTime(c.st) + " to " + fmtTime(c.en),
    "Uploaded: " + dateLine(v) + "   Views: " + nf.format(v.views) + chanLine(v), tags ? "Tags: " + tags : "",
  ].filter(Boolean).join("\n") };
}
function dlButton(listing) {
  const b = el("button", "dlb"); b.type = "button"; b.setAttribute("aria-label", "Download text");
  b.append(downloadIcon(), el("span", "t", "Download"));
  b.addEventListener("click", () => downloader.open(listing));
  return b;
}

// ---------- header ----------
const qInput = $("#q");
let typeTimer = 0;
$("#f").addEventListener("submit", (e) => { e.preventDefault(); clearTimeout(typeTimer); qInput.blur(); const q = qInput.value.trim(); go(q ? "?q=" + encodeURIComponent(q) : location.pathname, params().has("q")); });
qInput.addEventListener("input", () => {
  clearTimeout(typeTimer);
  typeTimer = setTimeout(() => {
    const q = qInput.value.trim(), inSearch = params().has("q");
    if (!q) { if (inSearch) go(location.pathname, true); return; }
    go(hrefWith({ q }, inSearch ? location.search : ""), inSearch);
  }, 400);
});

// ---------- shared pieces ----------
const main = $("#main");
// Swipe a clip or video row right to add it to the queue, left to remove it (touch only, so a mouse drag still selects text).
// The listener sits on #main, which stays in the page while views are swapped, so rows rendered later are covered too.
function swipeData(row, item) { row.dataset.qv = item.v; row.dataset.qt = String(Math.floor(item.t)); row.dataset.qn = item.n; row.dataset.qx = item.x || ""; }
attachSwipe(main, {
  rowSelector: ".card, .hit, .chap",
  touchOnly: true,
  itemOf: (row) => (row.dataset.qv ? { v: row.dataset.qv, t: Number(row.dataset.qt), n: row.dataset.qn, x: row.dataset.qx } : null),
  rightEnabled: (it) => !queue.has(it.v, it.t),
  leftEnabled: (it) => queue.has(it.v, it.t),
  onRight: (it) => queue.add(it),
  onLeft: (it) => { const i = queue.items().findIndex((x) => x.v === it.v && x.t === Math.floor(it.t)); if (i >= 0) queue.remove(i); },
});

function tagLink(t, small) { const a = navLink(tagHref(t.key, t.id), "tag" + (small ? " sm" : ""), t.name); return a; }
function videoCard(v, extra) {
  const card = el("article", "card");
  card.dataset.id = v.id; card.dataset.views = String(v.views); card.dataset.date = v.date;
  swipeData(card, { v: v.id, t: 0, n: v.title, x: v.ct || "" });
  const a = navLink("?v=" + encodeURIComponent(v.id), "cl");
  const th = el("div", "th");
  const img = el("img"); img.src = thumb(v.id); img.alt = ""; img.loading = "lazy"; img.decoding = "async";
  th.append(img, el("span", "b br", fmtTime(v.dur)));
  if (v.live) th.append(el("span", "b bl live", "LIVE"));
  else if (extra && extra.badge) th.append(el("span", "b bl", extra.badge));
  a.append(th, el("h3", "ti", v.title));
  const mt = el("div", "mt", dot(short(v.views) + " views", v.src ? CHANNEL : "", ago(v.date)));
  const tg = el("div", "tg");
  for (const [b] of topEntries(v.topics, 2)) tg.append(tagLink(topicTag(b), true));
  card.append(a, mt, tg);
  return card;
}
function clipCard(c) {
  const v = D.V[c.vi];
  const card = el("article", "card clipc");
  card.dataset.id = v.id; card.dataset.views = String(v.views); card.dataset.t = String(c.st);
  swipeData(card, { v: v.id, t: c.st, n: c.title, x: v.title });
  const a = el("a", "cl"); a.href = yt(v.id, c.st); a.target = "_blank"; a.rel = "noopener";
  const th = el("div", "th");
  const img = el("img"); img.src = thumb(v.id); img.alt = ""; img.loading = "lazy"; img.decoding = "async";
  th.append(img, el("span", "b bl", "\u25b6 " + fmtTime(c.st)), el("span", "b br", fmtTime(Math.max(0, c.en - c.st))));
  a.append(th, el("h3", "ti", c.title));
  const q = qButton({ v: v.id, t: c.st, n: c.title, x: v.title });
  q.classList.add("onthumb");
  const mt = el("div", "mt", dot(short(v.views) + " views", v.src ? CHANNEL : ""));
  mt.append(navLink("?v=" + encodeURIComponent(v.id), "vlink", v.title));
  const tg = el("div", "tg");
  if (c.m.sub.length) tg.append(tagLink(subTag(c.m.sub[0]), true));
  for (let b = 0; b < D.topics.length; b++) if (c.m.topic & (2 ** b)) { tg.append(tagLink(topicTag(b), true)); break; }
  card.append(a, q, mt, tg);
  return card;
}
function pager(page, pages) {
  const nav = el("nav", "pager"); nav.setAttribute("aria-label", "Pages");
  if (pages <= 1) return nav;
  const link = (n, text, cls) => { const a = navLink(hrefWith({ page: n > 1 ? String(n) : null }), "pg" + (cls ? " " + cls : ""), text); if (n === page && !cls) a.setAttribute("aria-current", "page"); return a; };
  if (page > 1) nav.append(link(page - 1, "\u2039 Prev", "pv"));
  const want = new Set([1, pages, page - 1, page, page + 1].filter((n) => n >= 1 && n <= pages));
  if (page <= 3) [2, 3, 4].forEach((n) => n <= pages && want.add(n));
  if (page >= pages - 2) [pages - 1, pages - 2, pages - 3].forEach((n) => n >= 1 && want.add(n));
  let last = 0;
  for (const n of [...want].sort((a, b) => a - b)) { if (n - last > 1) nav.append(el("span", "gap", "\u2026")); nav.append(link(n, String(n))); last = n; }
  if (page < pages) nav.append(link(page + 1, "Next \u203a", "nx"));
  return nav;
}
function tabs(items, cls) {
  const box = el("div", cls || "tabs"); box.setAttribute("role", "tablist");
  for (const it of items) { const a = navLink(it.href, "tab" + (it.on ? " on" : ""), it.text); if (it.on) a.setAttribute("aria-current", "true"); if (it.n != null) a.append(el("span", "n", short(it.n))); box.append(a); }
  return box;
}

// Selected tags as removable pills, and the filter panel (the same chip groups as before, behind a button).
let panelOpen = false, chips = null;
const panel = el("div", "fpanel");
function ensureChips() {
  if (chips) return;
  chips = createFilterChips(panel, GROUPS, { onChange: () => { const st = chips.state(); go(hrefWith({}, writeState(location.search, st, KEYS())) ); } });
}
function activeRow(st) {
  const row = el("div", "active");
  let n = 0;
  for (const key of KEYS()) for (const id of st[key] || []) {
    const c = chipOf(key, id); if (!c) continue; n++;
    const next = structuredClone(st); next[key] = next[key].filter((x) => x !== id);
    const a = navLink(hrefWith({}, writeState(location.search, next, KEYS())), "achip", c.name);
    a.setAttribute("aria-label", "Remove " + c.name);
    row.append(a);
  }
  if (n > 1) { const none = {}; for (const k of KEYS()) none[k] = []; row.append(navLink(hrefWith({}, writeState(location.search, none, KEYS())), "clear", "Clear")); }
  return n ? row : null;
}
function filterButton(st) {
  const n = Object.values(st).reduce((a, x) => a + x.length, 0);
  const b = el("button", "fbtn" + (panelOpen ? " open" : ""), "Filter" + (n ? " (" + n + ")" : "")); b.type = "button";
  b.setAttribute("aria-expanded", String(panelOpen));
  b.addEventListener("click", () => { panelOpen = !panelOpen; b.classList.toggle("open", panelOpen); b.setAttribute("aria-expanded", String(panelOpen)); panel.hidden = !panelOpen; if (panelOpen) chips.relayout(); });
  return b;
}
const anySel = (st) => Object.values(st).some((x) => x.length);

// ---------- listing (home, tag pages, filtered) ----------
const PER = 40;
const SORTS = [["views", "Most viewed"], ["new", "Newest"], ["old", "Oldest"], ["long", "Longest"]];
function sortVideos(list, how) {
  const a = list.slice();
  if (how === "new") a.sort((x, y) => (y.date > x.date ? 1 : y.date < x.date ? -1 : y.views - x.views));
  else if (how === "old") a.sort((x, y) => (!x.date ? 1 : !y.date ? -1 : x.date > y.date ? 1 : x.date < y.date ? -1 : y.views - x.views));
  else if (how === "long") a.sort((x, y) => y.dur - x.dur);
  else a.sort((x, y) => y.views - x.views);
  return a;
}
function sortClips(list, how) {
  const v = (c) => D.V[c.vi];
  const a = list.slice();
  if (how === "new") a.sort((x, y) => (v(y).date > v(x).date ? 1 : v(y).date < v(x).date ? -1 : x.vi - y.vi || x.st - y.st));
  else if (how === "old") a.sort((x, y) => (v(x).date > v(y).date ? 1 : v(x).date < v(y).date ? -1 : x.vi - y.vi || x.st - y.st));
  else if (how === "long") a.sort((x, y) => (y.en - y.st) - (x.en - x.st));
  else a.sort((x, y) => v(y).views - v(x).views || x.vi - y.vi || x.st - y.st);
  return a;
}
function chipCounts(st, tab) {
  const counts = {};
  for (const key of KEYS()) {
    const m = new Map(), seen = new Map();
    for (const c of D.C) {
      if (!passes(c.m, st, bitOf, key)) continue;
      const ids = [];
      if (key === "fw") for (const i of c.m.fw) ids.push(D.fwSlugs[i]);
      else if (key === "sub") for (const i of c.m.sub) ids.push(D.subSlugs[i]);
      else for (const ch of group(key).chips) if ((c.m[key] || 0) & ch.bit) ids.push(ch.id);
      for (const id of ids) {
        if (tab === "videos") { let s = seen.get(id); if (!s) seen.set(id, (s = new Set())); if (s.has(c.vi)) continue; s.add(c.vi); }
        m.set(id, (m.get(id) || 0) + 1);
      }
    }
    counts[key] = m;
  }
  return counts;
}
function topicStrip() {
  const box = el("div", "strip");
  const n = new Map();
  for (const c of D.C) for (let b = 0; b < D.topics.length; b++) if (c.m.topic & (2 ** b)) n.set(b, (n.get(b) || 0) + 1);
  const all = navLink("?p=tags", "tag more", "All tags");
  const pills = topEntries(n, 99).map(([b]) => tagLink(topicTag(b)));
  box.append(...pills, all);
  return { box, fit() {
    const rows = () => { let r = 0, last = -1e9; for (const k of box.children) if (!k.hidden) { if (k.offsetTop - last > 6) { r++; last = k.offsetTop; } } return r; };
    for (const p of pills) p.hidden = false;
    for (let i = pills.length - 1; i >= 0 && rows() > 2; i--) pills[i].hidden = true;
  } };
}
let stripFit = null;
addEventListener("resize", () => { stripFit && stripFit(); });

function renderList() {
  const p = params();
  const tab = p.get("tab") === "clips" ? "clips" : "videos";
  const sort = SORTS.some((s) => s[0] === p.get("sort")) ? p.get("sort") : "views";
  const st = readState(location.search, GROUPS);
  const filtered = anySel(st);
  const clips = filtered ? D.C.filter((c) => passes(c.m, st, bitOf)) : D.C;
  const vset = new Map();
  for (const c of clips) vset.set(c.vi, (vset.get(c.vi) || 0) + 1);
  const videos = filtered ? [...vset.keys()].map((i) => D.V[i]) : D.V;
  const list = tab === "clips" ? sortClips(clips, sort) : sortVideos(videos, sort);
  const pages = Math.max(1, Math.ceil(list.length / PER));
  const page = Math.min(pages, Math.max(1, parseInt(p.get("page") || "1", 10) || 1));

  const frag = document.createDocumentFragment();
  stripFit = null;
  if (filtered) {
    const names = [];
    for (const key of KEYS()) for (const id of st[key]) { const c = chipOf(key, id); if (c) names.push(c.name); }
    const h = el("h1", "ph", names.join(" + "));
    frag.append(h);
    // One topic picked: its subtopics as quick filters.
    if (st.topic.length === 1 && !st.sub.length) {
      const ti = group("topic").chips.findIndex((c) => c.id === st.topic[0]);
      const sc = new Map();
      for (const c of clips) for (const s of c.m.sub) if (D.subs[s][2] === ti) sc.set(s, (sc.get(s) || 0) + 1);
      if (sc.size) {
        const row = el("div", "subs");
        for (const [s, n] of topEntries(sc, 99)) { const a = navLink(hrefWith({ sub: D.subs[s][0] }), "tag", D.subs[s][1]); a.append(el("span", "n", String(n))); row.append(a); }
        frag.append(row);
      }
    }
  } else {
    const s = topicStrip(); frag.append(s.box); stripFit = s.fit;
  }
  const bar = el("div", "bar");
  bar.append(tabs([
    { text: "Videos", n: videos.length, href: hrefWith({ tab: null }), on: tab === "videos" },
    { text: "Clips", n: clips.length, href: hrefWith({ tab: "clips" }), on: tab === "clips" },
  ], "tabs kind"));
  ensureChips();
  const barr = el("div", "barr");
  barr.append(filterButton(st));
  if (list.length) {
    const label = filtered ? [...KEYS()].flatMap((key) => st[key].map((id) => chipOf(key, id)?.name).filter(Boolean)).join(" + ") : "all";
    const sortText = SORTS.find((s) => s[0] === sort)[1].toLowerCase();
    barr.append(dlButton({ label, sortText: sortText === "most viewed" ? "most viewed first" : sortText, fetched: D.fetched, mode: tab, modes: { videos: { items: () => sortVideos(videos, sort).map(videoItem) }, clips: { items: () => sortClips(clips, sort).map(clipItem) } } }));
  }
  bar.append(barr);
  frag.append(bar);
  frag.append(tabs(SORTS.map(([k, t]) => ({ text: t, href: hrefWith({ sort: k === "views" ? null : k }), on: sort === k })), "tabs sort"));
  panel.hidden = !panelOpen;
  frag.append(panel);
  const act = activeRow(st); if (act) frag.append(act);
  const grid = el("div", "grid");
  for (const it of list.slice((page - 1) * PER, page * PER)) grid.append(tab === "clips" ? clipCard(it) : videoCard(it, filtered && vset.get(it.i) ? { badge: plural(vset.get(it.i), "clip") } : null));
  if (!list.length) grid.append(el("p", "empty", "Nothing here"));
  frag.append(grid, pager(page, pages));
  main.replaceChildren(frag);
  chips.setAll(st);
  chips.setCounts(chipCounts(st, tab));
  if (stripFit) stripFit();
  document.title = (filtered ? $(".ph").textContent + " \u00b7 " : "") + "Hormozi Library";
}

// ---------- video page ----------
function renderVideo(id) {
  const v = D.byId.get(id);
  if (!v) { main.replaceChildren(el("p", "empty", "Video not found")); return; }
  const wrap = el("div", "vpage");
  const left = el("div", "vmain");
  const hero = el("a", "hero"); hero.href = yt(v.id); hero.target = "_blank"; hero.rel = "noopener"; hero.setAttribute("aria-label", "Play on YouTube");
  const img = el("img"); img.src = thumb(v.id, true); img.alt = "";
  hero.append(img, el("span", "play"), el("span", "b br", fmtTime(v.dur)));
  left.append(hero, el("h1", "vt", v.title));
  if (v.ct && v.ct.toLowerCase() !== v.title.toLowerCase()) left.append(el("p", "vct", v.ct));
  const meta = el("div", "vmeta");
  meta.append(el("b", null, nf.format(v.views) + " views"), " \u00b7 " + dot(v.src ? CHANNEL : "", v.date ? new Date(v.date + "T00:00:00Z").toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" }) : "", fmtTime(v.dur)));
  const watch = el("a", "watch", "Watch on YouTube"); watch.href = yt(v.id); watch.target = "_blank"; watch.rel = "noopener";
  left.append(meta, watch);
  const tg = el("div", "tg wrap");
  for (const [b] of topEntries(v.topics, 2)) tg.append(tagLink(topicTag(b)));
  for (const [s] of topEntries(v.subs, 3)) tg.append(tagLink(subTag(s)));
  const fm = {};
  for (const ci of v.clips) for (const g of facetGroups()) for (const c of g.chips) if (c.id !== "any" && c.id !== "none" && c.id !== "other" && (D.C[ci].m[g.key] & c.bit)) { const k = g.key + "\u0000" + c.id; fm[k] = (fm[k] || 0) + 1; }
  for (const [k] of Object.entries(fm).sort((a, b) => b[1] - a[1]).slice(0, 2)) { const [key, cid] = k.split("\u0000"); tg.append(tagLink({ key, id: cid, name: chipOf(key, cid).name })); }
  left.append(tg);
  if (v.clips.length) {
    left.append(el("h2", "sh", plural(v.clips.length, "clip")));
    const ol = el("ol", "chaps");
    for (const ci of v.clips) {
      const c = D.C[ci];
      const li = el("li", "chap");
      const ts = el("a", "ts", fmtTime(c.st)); ts.href = yt(v.id, c.st); ts.target = "_blank"; ts.rel = "noopener";
      const body = el("a", "cb"); body.href = yt(v.id, c.st); body.target = "_blank"; body.rel = "noopener";
      body.append(el("span", "ctl", c.title));
      const sm = el("span", "csm"); sm.dataset.ci = String(ci); body.append(sm);
      const cbw = el("div", "cbw"); cbw.dataset.ci = String(ci); cbw.append(body);
      swipeData(li, { v: v.id, t: c.st, n: c.title, x: v.title });
      li.append(ts, cbw, qButton({ v: v.id, t: c.st, n: c.title, x: v.title }));
      ol.append(li);
    }
    left.append(ol);
  }
  const right = el("aside", "related");
  right.append(el("h2", "sh", "Related"));
  const jac = (A, B) => { if (!A.size || !B.size) return 0; let n = 0; for (const k of A.keys()) if (B.has(k)) n++; return n / (A.size + B.size - n); };
  const score = (o) => jac(v.subs, o.subs) + 0.3 * jac(v.topics, o.topics);
  const rel = D.V.filter((o) => o !== v).map((o) => [o, score(o)]).filter((x) => x[1] > 0).sort((a, b) => b[1] - a[1] || b[0].views - a[0].views).slice(0, 12).map((x) => x[0]);
  const grid = el("div", "grid rgrid");
  for (const o of rel.length ? rel : sortVideos(D.V.filter((o) => o !== v), "views").slice(0, 12)) grid.append(videoCard(o));
  right.append(grid);
  wrap.append(left, right);
  main.replaceChildren(wrap);
  reclips().then((R) => {
    const list = R[v.id]; if (!list || !v.clips.length) return;
    const by = new Map();
    for (const r of list) { let k = v.clips[0]; for (const ci of v.clips) if (D.C[ci].st <= r[0] + 1) k = ci; if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
    for (const [ci, rs] of by) {
      const host = wrap.querySelector('.cbw[data-ci="' + ci + '"]'); if (!host) continue;
      const d = el("details", "rcd"); d.append(el("summary", null, plural(rs.length, "reclip")));
      const ul = el("ul", "rcl");
      for (const r of rs.sort((a, b) => b[5] - a[5])) {
        const li = el("li"); const a = el("a", null, r[3]); a.href = yt(r[2]); a.target = "_blank"; a.rel = "noopener";
        li.append(a, el("span", "rcm", " " + dot(fmtTime(r[4]), short(r[5]) + " views", "MoreMozi"))); ul.append(li);
      }
      d.append(ul); host.append(d);
    }
  }).catch(() => {});
  summaries().then((S) => { for (const sm of wrap.querySelectorAll(".csm")) { const t = S[Number(sm.dataset.ci)]; if (t) sm.textContent = t; else sm.remove(); } }).catch(() => {});
  document.title = v.title + " \u00b7 Hormozi Library";
}

// ---------- tags index ----------
function renderTags() {
  const box = el("div", "tagsp");
  const head = el("div", "tagshead");
  head.append(el("h1", "ph", "Tags"));
  const find = el("input", "tfind"); find.type = "search"; find.placeholder = "Find a tag"; find.setAttribute("aria-label", "Find a tag"); find.autocomplete = "off"; find.autocapitalize = "none"; find.spellcheck = false;
  head.append(find);
  box.append(head);
  const cnt = (key) => chipCounts({ topic: [], sub: [], stage: [], constraint: [], type: [], format: [], src: [], fw: [] }, "clips")[key];
  const all = chipCounts(Object.fromEntries(KEYS().map((k) => [k, []])), "clips");
  const pill = (key, c) => { const a = navLink(tagHref(key, c.id), "tag", c.name); a.append(el("span", "n", nf.format(all[key].get(c.id) || 0))); a.dataset.name = c.name.toLowerCase(); return a; };
  // Topics with their subtopics
  const sec = el("section", "tsec"); sec.append(el("h2", "sh", "Topics"));
  const tg = el("div", "tgrid");
  const topicsSorted = group("topic").chips.map((c, i) => [c, i]).sort((a, b) => (all.topic.get(b[0].id) || 0) - (all.topic.get(a[0].id) || 0));
  for (const [c, i] of topicsSorted) {
    const blk = el("div", "tblk");
    const big = pill("topic", c); big.classList.add("big");
    const subs = el("div", "tsubs");
    for (const s of group("sub").chips.filter((s) => s.topic === i).sort((a, b) => (all.sub.get(b.id) || 0) - (all.sub.get(a.id) || 0))) subs.append(pill("sub", s));
    blk.append(big, subs); tg.append(blk);
  }
  sec.append(tg); box.append(sec);
  for (const key of ["stage", "constraint", "type", "format", "src", "fw"]) {
    const g = group(key);
    const s = el("section", "tsec"); s.append(el("h2", "sh", g.label));
    const row = el("div", "tags");
    const list = g.chips.slice().sort((a, b) => (all[key].get(b.id) || 0) - (all[key].get(a.id) || 0)).filter((c) => all[key].get(c.id));
    list.forEach((c, i) => { const a = pill(key, c); if (key === "fw" && i >= 60) { a.hidden = true; a.dataset.extra = "1"; } row.append(a); });
    s.append(row);
    if (key === "fw" && list.length > 60) {
      const more = el("button", "morebtn", "Show all " + list.length); more.type = "button";
      more.addEventListener("click", () => { for (const a of row.querySelectorAll("[data-extra]")) { a.hidden = false; delete a.dataset.extra; } more.remove(); });
      s.append(more);
    }
    box.append(s);
  }
  find.addEventListener("input", () => {
    const q = find.value.trim().toLowerCase();
    for (const a of box.querySelectorAll("a.tag")) { if (a.dataset.extra && !q) { a.hidden = true; continue; } a.hidden = !!q && !a.dataset.name.includes(q); }
    for (const b of box.querySelectorAll(".tblk")) b.hidden = !!q && ![...b.querySelectorAll("a.tag")].some((a) => !a.hidden);
    for (const s of box.querySelectorAll(".tsec")) s.hidden = !!q && ![...s.querySelectorAll("a.tag")].some((a) => !a.hidden);
    const mb = box.querySelector(".morebtn"); if (mb) mb.hidden = !!q;
  });
  main.replaceChildren(box);
  document.title = "Tags \u00b7 Hormozi Library";
}

// ---------- transcript search ----------
let run = 0;
const SPER = 20, HIT_FIRST = 2, HIT_STEP = 8;
function snippet(text, ranges) {
  const box = el("span", "tx");
  const tk = tokens(text), mark = new Array(tk.length).fill(false);
  for (const [a, b] of ranges) for (let i = a; i < b && i < tk.length; i++) if (i >= 0) mark[i] = true;
  let pos = 0, i = 0;
  while (i < tk.length) {
    if (!mark[i]) { i++; continue; }
    let j = i; while (j + 1 < tk.length && mark[j + 1]) j++;
    if (tk[i].s > pos) box.append(text.slice(pos, tk[i].s));
    box.append(el("mark", null, text.slice(tk[i].s, tk[j].e)));
    pos = tk[j].e; i = j + 1;
  }
  if (pos < text.length) box.append(text.slice(pos));
  return box;
}
async function hitRows(v, hits, ul) {
  const need = new Set();
  for (const h of hits) { need.add(h.pid); if (h.matches.some((m) => m.cross)) need.add(h.pid + 1); }
  const texts = await eng.passages([...need]);
  for (const h of hits) {
    const p = texts.get(h.pid);
    let text = p.text; const ranges = [];
    const ownLen = tokens(p.text).length;
    for (const m of h.matches) {
      if (m.cross) {
        ranges.push([m.off, m.off + m.cross]);
        const nx = texts.get(h.pid + 1), ntk = tokens(nx.text), keep = Math.min(ntk.length, m.len - m.cross + 6);
        if (text === p.text) text = p.text + " " + nx.text.slice(0, ntk[keep - 1].e);
        ranges.push([ownLen, ownLen + m.len - m.cross]);
      } else ranges.push([m.off, m.off + m.len]);
    }
    const li = el("li", "hit");
    const a = el("a", "hl"); a.href = clipUrl(v.id, h.at); a.target = "_blank"; a.rel = "noopener";
    a.append(el("span", "ts", fmtTime(h.at)), snippet(text, ranges));
    swipeData(li, { v: v.id, t: clipStart(h.at), n: v.title, x: text.slice(0, 120) });
    li.append(a, qButton({ v: v.id, t: clipStart(h.at), n: v.title, x: text.slice(0, 120) }));
    ul.append(li);
  }
}
function resultRow(g) {
  const v = D.V[g.ci];
  const row = el("article", "sr");
  row.dataset.id = v.id; row.dataset.views = String(v.views); row.dataset.n = String(g.hits.length);
  const th = navLink("?v=" + encodeURIComponent(v.id), "sth");
  const img = el("img"); img.src = thumb(v.id); img.alt = ""; img.loading = "lazy";
  th.append(img, el("span", "b br", fmtTime(v.dur)));
  const body = el("div", "sb");
  body.append(navLink("?v=" + encodeURIComponent(v.id), "st", v.title));
  body.append(el("div", "mt", dot(short(v.views) + " views", v.src ? CHANNEL : "", plural(g.hits.length, "match").replace(/matchs/, "matches"), ago(v.date))));
  const head = el("div", "srh"); head.append(th, body);
  const ul = el("ul", "hits");
  row.append(head, ul);
  let n = Math.min(HIT_FIRST, g.hits.length);
  hitRows(v, g.hits.slice(0, n), ul).catch(console.error);
  if (g.hits.length > n) {
    const more = el("button", "morebtn sm"); more.type = "button";
    const label = () => "+" + (g.hits.length - n) + " more";
    more.textContent = label();
    more.addEventListener("click", async () => { more.disabled = true; const next = g.hits.slice(n, n + HIT_STEP); n += next.length; await hitRows(v, next, ul).catch(console.error); more.disabled = false; if (n >= g.hits.length) more.remove(); else more.textContent = label(); });
    row.append(more);
  }
  return row;
}
function clipAt(v, at) { let row = null; for (const ci of v.clips) { if (D.C[ci].st <= at + 1) row = D.C[ci]; else break; } return row; }
const EMPTY_M = { src: 0, topic: 0, stage: 0, constraint: 0, type: 0, format: 0, fw: [], sub: [] };
let lastSearch = null;   // { q, groups } annotated hits of the last query
async function renderSearch(q) {
  const my = ++run;
  const p = params();
  const sort = ["views", "matches", "new"].includes(p.get("sort")) ? p.get("sort") : "views";
  const st = readState(location.search, GROUPS);
  const status = el("h1", "ph", "Searching\u2026");
  main.replaceChildren(status);
  await engine();
  let groups;
  if (lastSearch && lastSearch.q === q) groups = lastSearch.groups;
  else {
    const r = await eng.search(q);
    if (my !== run) return;
    groups = [];
    for (const g of r.groups) {
      const v = D.byId.get(eng.videos[g.vi][0]); if (!v) continue;
      const texts = await eng.passages([...new Set(g.hits.map((h) => h.pid))]);
      if (my !== run) return;
      groups.push({ ci: v.i, hits: g.hits.map((h) => { const at = tokenTime(texts.get(h.pid), Math.min(...h.matches.map((m) => m.off))); const c = clipAt(v, at); return { ...h, at, m: c ? c.m : { ...EMPTY_M, src: v.src ? 2 : 1 }, ci: c ? c.i : v.clips.length ? v.clips[0] : -1 }; }) });
    }
    lastSearch = { q, groups };
  }
  if (my !== run) return;
  const kept = [];
  for (const g of groups) { const hits = g.hits.filter((h) => passes(h.m, st, bitOf)); if (hits.length) kept.push({ ci: g.ci, hits }); }
  const total = kept.reduce((s, g) => s + g.hits.length, 0);
  const V = (g) => D.V[g.ci];
  if (sort === "matches") kept.sort((a, b) => b.hits.length - a.hits.length || V(b).views - V(a).views);
  else if (sort === "new") kept.sort((a, b) => (V(b).date > V(a).date ? 1 : V(b).date < V(a).date ? -1 : 0));
  else kept.sort((a, b) => V(b).views - V(a).views);
  const pages = Math.max(1, Math.ceil(kept.length / SPER));
  const page = Math.min(pages, Math.max(1, parseInt(p.get("page") || "1", 10) || 1));
  const frag = document.createDocumentFragment();
  const h = el("h1", "ph");
  h.append(total ? plural(total, "match").replace(/matchs/, "matches") + " in " + plural(kept.length, "video") : "No matches");
  frag.append(h);
  const bar = el("div", "bar");
  bar.append(tabs([["views", "Most viewed"], ["matches", "Matches"], ["new", "Newest"]].map(([k, t]) => ({ text: t, href: hrefWith({ sort: k === "views" ? null : k }), on: sort === k })), "tabs sort"));
  ensureChips();
  const barr = el("div", "barr");
  barr.append(filterButton(st));
  if (kept.length) {
    const sortText = { views: "most viewed first", matches: "most matches first", new: "newest first" }[sort];
    const clipItems = () => { const out = []; for (const g of kept) { const v = D.V[g.ci]; const seen = new Set(); for (const h of g.hits) { if (h.ci < 0) { if (!seen.has(-1)) { seen.add(-1); out.push(videoItem(v)); } } else if (!seen.has(h.ci)) seen.add(h.ci); } for (const ci of [...seen].filter((x) => x >= 0).sort((x, y) => D.C[x].st - D.C[y].st)) out.push(clipItem(D.C[ci])); } return out; };
    barr.append(dlButton({ label: "search " + q, sortText, fetched: D.fetched, mode: "clips", choose: true, modes: { videos: { items: () => kept.map((g) => videoItem(D.V[g.ci])) }, clips: { items: clipItems } } }));
  }
  bar.append(barr);
  frag.append(bar);
  panel.hidden = !panelOpen;
  frag.append(panel);
  const act = activeRow(st); if (act) frag.append(act);
  const list = el("div", "results");
  for (const g of kept.slice((page - 1) * SPER, page * SPER)) list.append(resultRow(g));
  frag.append(list, pager(page, pages));
  main.replaceChildren(frag);
  chips.setAll(st);
  const counts = {};
  for (const key of KEYS()) {
    const m = new Map();
    for (const g of groups) for (const hh of g.hits) {
      if (!passes(hh.m, st, bitOf, key)) continue;
      if (key === "fw") for (const i of hh.m.fw) m.set(D.fwSlugs[i], (m.get(D.fwSlugs[i]) || 0) + 1);
      else if (key === "sub") for (const i of hh.m.sub) m.set(D.subSlugs[i], (m.get(D.subSlugs[i]) || 0) + 1);
      else for (const c of group(key).chips) if ((hh.m[key] || 0) & c.bit) m.set(c.id, (m.get(c.id) || 0) + 1);
    }
    counts[key] = m;
  }
  chips.setCounts(counts);
  document.title = q + " \u00b7 Hormozi Library";
}

// ---------- router ----------
let first = true;
async function render(nav) {
  await dataReady;
  const p = params();
  // old links: #q=words
  const hm = location.hash.match(/^#q=(.*)$/);
  if (hm) { let q = ""; try { q = decodeURIComponent(hm[1]); } catch {} history.replaceState(null, "", hrefWith({ q: q || null })); return render(nav); }
  const route = p.get("v") ? "video" : p.get("p") === "tags" ? "tags" : p.get("q") ? "search" : "list";
  document.documentElement.dataset.ready = "";
  if (document.documentElement.dataset.route !== route) panelOpen = false;
  document.documentElement.dataset.route = route;
  if (document.activeElement !== qInput) qInput.value = p.get("q") || "";
  $("#tagslink").classList.toggle("on", route === "tags");
  if (route === "video") renderVideo(p.get("v"));
  else if (route === "tags") renderTags();
  else if (route === "search") await renderSearch(p.get("q").trim());
  else renderList();
  if (nav && !first) scrollTo(0, 0);
  first = false;
  document.documentElement.dataset.ready = "1";
}
addEventListener("hashchange", () => { if (/^#q=/.test(location.hash)) render(true); });
render(false).catch((e) => { console.error(e); main.replaceChildren(el("p", "empty", "Could not load the library. Check the connection and reload.")); });
