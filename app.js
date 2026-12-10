import { Engine, fmtTime, clipUrl, clipStart, tokenTime } from "./engine.js?v=mxhzxj80";
import { tokens } from "./tok.js?v=mxhzxj80";
import { createQueue, attachSwipe } from "./queue.js?v=mxhzxj80";
import { mountQueueSheet } from "./queue-ui.js?v=mxhzxj80";
import { createTree } from "./tree.js?v=mxhzxj80";
import { createFilterChips, readState, writeState, passes, facetGroups, frameworkGroup } from "./filters.js?v=mxhzxj80";

const $ = (s) => document.querySelector(s);
const fetchBuf = async (url, fresh) => {
  const r = await fetch(url, fresh ? { cache: "no-cache" } : undefined);
  if (!r.ok) throw new Error(r.status + " " + url);
  return r.arrayBuffer();
};
const eng = new Engine("", fetchBuf);
const ready = eng.init();
ready.catch(() => {});
window.__engine = eng; // handy when testing

const VIDEO_PAGE = 10, HIT_FIRST = 3, HIT_STEP = 6;
let run = 0, current = null, shown = 0, lastQ = null;

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const plural = (n, w) => n.toLocaleString("en-US") + " " + w + (n === 1 ? "" : w.endsWith("ch") ? "es" : "s");
const durText = (s) => { const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60); return h ? h + " h" + (m ? " " + m + " min" : "") : m + " min"; };
const dateText = (d) => { if (!d) return ""; const [y, m, dd] = d.split("-").map(Number); return new Date(Date.UTC(y, m - 1, dd)).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" }); };

function snippet(text, ranges) {
  const box = el("div", "tx");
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

async function buildHits(vi, hits, container, firstIndex) {
  const vid = eng.videos[vi];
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
    const at = tokenTime(p, Math.min(...h.matches.map((m) => m.off)));
    const li = el("li", "hit");
    const a = el("a");
    a.href = clipUrl(vid[0], at); a.target = "_blank"; a.rel = "noopener"; a.draggable = false;
    a.dataset.v = vid[0]; a.dataset.t = String(clipStart(at)); a.dataset.n = vid[1]; a.dataset.x = text.slice(0, 120);
    const meta = el("div", "hm");
    meta.append(el("span", "ts", fmtTime(at)));
    const segEl = el("span", "seg"); meta.append(segEl);
    a.append(meta, snippet(text, ranges));
    li.append(a);
    container.append(li);
    eng.segmentAt(vi, at).then((s) => { if (s) segEl.textContent = "Segment from " + fmtTime(s[0]) + ": " + s[1]; }).catch(() => {});
  }
}

function videoCard(group) {
  const vid = eng.videos[group.vi];
  const card = el("section", "vid");
  const head = el("div", "vh");
  head.append(el("h2", "vt", vid[1]));
  const vm = el("div", "vm");
  const b = el("b", null, plural(group.hits.length, "match"));
  vm.append(b, " · " + [dateText(vid[2]), vid[3] ? durText(vid[3]) : ""].filter(Boolean).join(" · "));
  head.append(vm);
  const ul = el("ul", "hits");
  card.append(head, ul);
  let n = Math.min(HIT_FIRST, group.hits.length);
  buildHits(group.vi, group.hits.slice(0, n), ul).catch(showError);
  if (group.hits.length > n) {
    const more = el("button", "showmore"); more.type = "button";
    const label = () => "Show " + Math.min(HIT_STEP, group.hits.length - n) + " more";
    more.textContent = label();
    more.addEventListener("click", async () => {
      more.disabled = true;
      const next = group.hits.slice(n, n + HIT_STEP); n += next.length;
      await buildHits(group.vi, next, ul).catch(showError);
      more.disabled = false;
      if (n >= group.hits.length) more.remove(); else more.textContent = label();
    });
    card.append(more);
  }
  return card;
}

function showError(e) {
  console.error(e);
  $("#status").textContent = "Could not load search data. Check the connection and try again.";
}

function sortGroups(groups, how) {
  const d = (g) => eng.videos[g.vi][2] || "";
  const arr = groups.slice();
  if (how === "new") arr.sort((a, b) => (d(b) > d(a) ? 1 : d(b) < d(a) ? -1 : 0));
  else if (how === "old") arr.sort((a, b) => (!d(a) ? 1 : !d(b) ? -1 : d(a) > d(b) ? 1 : d(a) < d(b) ? -1 : 0));
  else arr.sort((a, b) => b.hits.length - a.hits.length || (d(b) > d(a) ? 1 : -1));
  return arr;
}

function renderPage() {
  const list = current.sorted, res = $("#results");
  const next = list.slice(shown, shown + VIDEO_PAGE);
  for (const g of next) res.append(videoCard(g));
  shown += next.length;
  $("#morewrap").hidden = shown >= list.length;
  $("#more").textContent = "Show " + Math.min(VIDEO_PAGE, list.length - shown) + " more of " + (list.length - shown) + " videos";
}

async function doSearch(q, fromHash) {
  q = q.trim();
  const my = ++run;
  $("#results").replaceChildren(); $("#morewrap").hidden = true; $("#note").hidden = true;
  if (!q) { lastQ = ""; allGroups = null; current = null; if (!fromHash) writeQuery(""); showTree(); return; }
  showResults();
  lastQ = q;
  if (!fromHash) writeQuery(q);
  $("#bar").hidden = false; $("#status").textContent = "Searching...";
  try {
    await ready;
    const r = await eng.search(q);
    if (my !== run) return;
    if (!r.clauses.length) { $("#status").textContent = "Type a word or a quoted phrase."; $("#sortwrap").hidden = true; return; }
    const aliasNote = r.clauses.flatMap((c) => c.pos.filter((a) => a.length > 1).map((a) => a.slice(1))).flat();
    if (aliasNote.length) { $("#note").textContent = "Also counting these spellings: " + [...new Set(aliasNote)].join(", ") + "."; $("#note").hidden = false; }
    await topicsReady;
    allGroups = await annotate(r.groups);
    countChips(allGroups);
    const groups = filterHits(allGroups);
    const total = groups.reduce((s, g) => s + g.hits.length, 0);
    if (!total) {
      $("#sortwrap").hidden = true;
      $("#status").textContent = "No matches";
      current = { r, sorted: [] };
      if (r.total && chips.anySelected()) { $("#results").append(el("p", "empty", "No matches in the selected categories.")); return; }
      const why = r.missing.length ? "These words never appear in the transcripts: " + r.missing.join(", ") + "." : r.clauses.length > 1 || r.clauses[0].phrase ? "No passage has all of that. Try fewer words, or remove the quotes." : "";
      if (why) $("#results").append(el("p", "empty", why));
      return;
    }
    $("#sortwrap").hidden = false;
    $("#status").textContent = plural(total, "match") + " in " + plural(groups.length, "video");
    current = { r, sorted: sortGroups(groups, $("#sort").value) };
    shown = 0; renderPage();
  } catch (e) { if (my === run) showError(e); }
}

$("#f").addEventListener("submit", (e) => { e.preventDefault(); $("#q").blur(); doSearch($("#q").value); });
$("#more").addEventListener("click", renderPage);
$("#sort").addEventListener("change", () => { if (!current) return; $("#results").replaceChildren(); current.sorted = sortGroups(filterHits(allGroups || current.r.groups), $("#sort").value); shown = 0; renderPage(); });

// Filter chips. d/topics.bin holds the broad topics, the framework names, and per video the clips as
// [start seconds, topic mask, stage mask, constraint mask, business mask, format mask, [framework indexes]].
// A hit belongs to the clip whose time range contains the hit's own time (the time of the matched words).
// Chips in one group combine with OR, groups with AND. Chip counts are hits of the current search that pass every other group.
let topicData = null;
const topicsReady = eng.json("d/topics.bin").then((j) => { topicData = j; }).catch(() => { topicData = null; });
const MASK_KEYS = ["topic", "stage", "constraint", "type", "format"];
let chips = createFilterChips($("#filters"), [], { onChange: chipsChanged });
let GROUPS_DEF = [];
function setupChips() {
  const topics = { key: "topic", label: "Topics", chips: (topicData?.topics || []).map(([id, name], i) => ({ id, name, bit: 2 ** i })) };
  const groups = [topics, ...facetGroups(), frameworkGroup(topicData?.frameworks || [])];
  for (const g of groups) g.chips.forEach((c, i) => { if (c.bit == null) c.bit = g.key === "fw" ? i : 2 ** i; });
  GROUPS_DEF = groups;
  chips.setGroups(groups);
  chips.setAll(readState(location.search, GROUPS_DEF));
  renderActive();
}
function syncUrl() {
  const url = location.pathname + writeState(location.search, chips.state(), chips.keys());
  history.replaceState(null, "", url);
}
function chipsChanged() {
  syncUrl();
  renderActive();
  if (view === "tree") renderTreeView(); else applyFilters();
}
topicsReady.then(setupChips);

// Active chips under the groups: each removes itself.
function renderActive() {
  const box = $("#active"); box.replaceChildren();
  const st = chips.state();
  let n = 0;
  for (const key of chips.keys()) for (const id of st[key] || []) {
    const g = GROUPS_DEF.find((x) => x.key === key);
    const c = g && g.chips.find((x) => x.id === id);
    const name = c ? c.name : id;
    n++;
    const b = el("button", "achip", name); b.type = "button"; b.setAttribute("aria-label", "Remove " + name);
    b.addEventListener("click", () => { chips.toggle(key, id); chipsChanged(); });
    box.append(b);
  }
  $("#clear").hidden = n === 0;
}
$("#clear").addEventListener("click", () => { chips.clearAll(); chipsChanged(); });

// Masks of the clip that contains time "at" in video vi.
function masksAt(vi, at) {
  const clips = topicData?.clips?.[vi];
  const out = { topic: 0, stage: 0, constraint: 0, type: 0, format: 0, fw: [] };
  if (!clips || !clips.length) return out;
  let row = null;
  for (const c of clips) { if (c[0] <= at + 1) row = c; else break; }
  if (!row) return out;
  MASK_KEYS.forEach((k, i) => { out[k] = row[i + 1] || 0; });
  out.fw = row[6] || [];
  return out;
}

let allGroups = null;   // hits of the current search before the chips, each hit with its clip masks
async function annotate(groups) {
  const out = [];
  for (const g of groups) {
    const need = new Set();
    for (const h of g.hits) need.add(h.pid);
    const texts = await eng.passages([...need]);
    out.push({ vi: g.vi, hits: g.hits.map((h) => {
      const p = texts.get(h.pid);
      const at = tokenTime(p, Math.min(...h.matches.map((m) => m.off)));
      return { ...h, masks: masksAt(g.vi, at) };
    }) });
  }
  return out;
}
const bitOf = (key, id) => chips.bitOf(key, id);
const groupChips = (key) => { const g = GROUPS_DEF.find((x) => x.key === key); return g ? g.chips : []; };
const fwId = (i) => { const c = groupChips("fw")[i]; return c ? c.id : null; };
function countChips(groups) {
  const st = chips.state();
  const counts = {};
  for (const key of chips.keys()) counts[key] = new Map();
  for (const g of groups) for (const h of g.hits) {
    for (const key of chips.keys()) {
      if (!passes(h.masks, st, bitOf, key)) continue;
      const m = counts[key];
      if (key === "fw") { for (const i of h.masks.fw) { const id = fwId(i); if (id) m.set(id, (m.get(id) || 0) + 1); } }
      else { const mask = h.masks[key] || 0; for (const c of groupChips(key)) if (mask & c.bit) m.set(c.id, (m.get(c.id) || 0) + 1); }
    }
  }
  chips.setCounts(counts);
}
function filterHits(groups) {
  const st = chips.state();
  const out = [];
  for (const g of groups) {
    const hits = g.hits.filter((h) => passes(h.masks, st, bitOf));
    if (hits.length) out.push({ vi: g.vi, hits });
  }
  return out;
}
function applyFilters() {
  if (!allGroups) return;
  countChips(allGroups);
  const groups = filterHits(allGroups);
  const total = groups.reduce((s, g) => s + g.hits.length, 0);
  const r = current?.r;
  $("#results").replaceChildren(); $("#morewrap").hidden = true; shown = 0;
  if (!total) {
    $("#sortwrap").hidden = true;
    $("#status").textContent = "No matches";
    if (chips.anySelected()) $("#results").append(el("p", "empty", "No matches in the selected categories."));
    return;
  }
  $("#sortwrap").hidden = false;
  $("#status").textContent = plural(total, "match") + " in " + plural(groups.length, "video");
  current = { r, sorted: sortGroups(groups, $("#sort").value) };
  renderPage();
}


// Queue: swipe a result row right to add it, left to remove it. The count sits in the pill at the bottom right.
const queue = createQueue();
mountQueueSheet(queue);
const clipOf = (row) => { const a = row.querySelector("a"); return a ? { v: a.dataset.v, t: Number(a.dataset.t), n: a.dataset.n, x: a.dataset.x } : null; };
const swipeOpts = {
  rowSelector: ".hit",
  itemOf: clipOf,
  rightEnabled: (it) => !queue.has(it.v, it.t),
  leftEnabled: (it) => queue.has(it.v, it.t),
  onRight: (it) => queue.add(it),
  onLeft: (it) => { const i = queue.items().findIndex((x) => x.v === it.v && x.t === Math.floor(it.t)); if (i >= 0) queue.remove(i); },
};
attachSwipe($("#results"), { ...swipeOpts, rowSelector: ".hit" });
attachSwipe($("#tree"), { ...swipeOpts, rowSelector: ".clip" });
// ---------- view: tree while the query is empty, transcript hits otherwise. The query and the chips are in the URL query. ----------
let view = "tree";
const tree = createTree($("#tree"), {
  queue,
  passes: (m, skip) => passes(m, chips.state(), bitOf, skip),
  statusEl: $("#status"),
  emptyEl: $("#empty"),
});
const treeReady = eng.json("d/browse.json").then((j) => tree.load(j)).catch((e) => console.error(e));
function queryFromUrl() {
  const p = new URLSearchParams(location.search);
  if (p.has("q")) return p.get("q");
  const m = location.hash.match(/^#q=(.*)$/);
  if (m) { try { return decodeURIComponent(m[1]); } catch { return ""; } }
  return "";
}
function writeQuery(q) {
  const p = new URLSearchParams(location.search);
  if (q.trim()) p.set("q", q.trim()); else p.delete("q");
  const s = p.toString().replace(/%2C/g, ",");
  history.replaceState(null, "", location.pathname + (s ? "?" + s : ""));
}
function showTree() {
  view = "tree";
  $("#results").replaceChildren(); $("#morewrap").hidden = true; $("#note").hidden = true;
  $("#sortwrap").hidden = true;
  $("#bar").hidden = false;
  $("#tree").hidden = false;
  treeReady.then(() => { if (view === "tree") renderTreeView(); });
}
function renderTreeView() {
  tree.render(chips.anySelected());
  chips.setCounts(tree.chipCounts(chips.keys(), groupChips));
}
function showResults() {
  view = "results";
  $("#tree").hidden = true; $("#empty").hidden = true;
}
// Typing switches views: empty shows the tree, text shows hits (after a short pause).
let typeTimer = 0;
$("#q").addEventListener("input", () => {
  clearTimeout(typeTimer);
  const q = $("#q").value.trim();
  if (!q) { writeQuery(""); doSearch("", true); return; }
  typeTimer = setTimeout(() => doSearch(q), 350);
});
addEventListener("hashchange", () => { if (!/^#q=/.test(location.hash)) return; const q = queryFromUrl(); writeQuery(q); $("#q").value = q; doSearch(q, true); });
addEventListener("popstate", () => { const q = queryFromUrl(); $("#q").value = q; chips.setAll(readState(location.search, GROUPS_DEF)); renderActive(); doSearch(q, true); });
{
  const q = queryFromUrl();
  $("#q").value = q;
  if (location.hash) writeQuery(q);   // old links used #q=
  doSearch(q, true);
  treeReady.then(() => { document.documentElement.dataset.ready = "1"; });
}
