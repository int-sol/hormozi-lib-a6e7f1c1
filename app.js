import { Engine, fmtTime, clipUrl, clipStart, tokenTime } from "./engine.js?v=mxhz02zo";
import { tokens } from "./tok.js?v=mxhz02zo";
import { createQueue, attachSwipe } from "./queue.js?v=mxhz02zo";
import { mountQueueSheet } from "./queue-ui.js?v=mxhz02zo";
import { createChipBar, readState, writeState, passes } from "./filters.js?v=mxhz02zo";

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
  if (!q) { $("#bar").hidden = true; return; }
  lastQ = q;
  if (!fromHash) history.replaceState(null, "", location.search + "#q=" + encodeURIComponent(q));
  $("#bar").hidden = false; $("#status").textContent = "Searching...";
  try {
    await ready;
    const r = await eng.search(q);
    if (my !== run) return;
    if (!r.clauses.length) { $("#status").textContent = "Type a word or a quoted phrase."; $("#sortwrap").hidden = true; return; }
    const aliasNote = r.clauses.flatMap((c) => c.pos.filter((a) => a.length > 1).map((a) => a.slice(1))).flat();
    if (aliasNote.length) { $("#note").textContent = "Also counting these spellings: " + [...new Set(aliasNote)].join(", ") + "."; $("#note").hidden = false; }
    await topicsReady;
    const groups = await filterGroups(r.groups);
    const total = groups.reduce((s, g) => s + g.hits.length, 0);
    if (!total) {
      $("#sortwrap").hidden = true;
      $("#status").textContent = "No matches";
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
$("#sort").addEventListener("change", () => { if (!current) return; $("#results").replaceChildren(); current.sorted = sortGroups(current.r.groups, $("#sort").value); shown = 0; renderPage(); });

// Category chips. d/topics.bin holds the broad topics and, per video, the clips as [start seconds, topic bitmask].
// A hit belongs to the clip whose time range contains the hit's own time (the time of the matched words).
let topicData = null;
const topicsReady = eng.json("d/topics.bin").then((j) => { topicData = j; }).catch(() => { topicData = null; });
const topicGroups = () => [{ key: "topic", label: "Categories", chips: (topicData?.topics || []).map(([id, name], i) => ({ id, name, bit: 2 ** i })) }];
let chips = createChipBar($("#filters"), []);
const GROUP_KEYS = ["topic"];
const bitLookup = new Map();
function bitOf(key, id) { return bitLookup.get(key + "\u0000" + id) || 0; }
function setupChips() {
  const groups = topicGroups();
  for (const g of groups) for (const c of g.chips) bitLookup.set(g.key + "\u0000" + c.id, c.bit);
  chips = createChipBar($("#filters"), groups, { onChange: chipsChanged });
  chips.setAll(readState(location.search, GROUP_KEYS));
}
function syncUrl() {
  const url = location.pathname + writeState(location.search, chips.state(), GROUP_KEYS) + location.hash;
  history.replaceState(null, "", url);
}
function chipsChanged() {
  syncUrl();
  if (current || lastQ) { $("#results").replaceChildren(); doSearch($("#q").value || lastQ || "", true); }
}
topicsReady.then(setupChips);

// Topic mask of the clip that contains time "at" in video vi. 0 when no clip covers it.
function maskAt(vi, at) {
  const clips = topicData?.clips?.[vi];
  if (!clips || !clips.length) return 0;
  let m = 0;
  for (const [s, mask] of clips) { if (s <= at + 1) m = mask; else break; }
  return m;
}

async function filterGroups(groups) {
  if (!chips.anySelected() || !topicData) return groups;
  const state = chips.state();
  const out = [];
  for (const g of groups) {
    const need = new Set();
    for (const h of g.hits) need.add(h.pid);
    const texts = await eng.passages([...need]);
    const hits = g.hits.filter((h) => {
      const p = texts.get(h.pid);
      const at = tokenTime(p, Math.min(...h.matches.map((m) => m.off)));
      return passes({ topic: maskAt(g.vi, at) }, state, bitOf);
    });
    if (hits.length) out.push({ vi: g.vi, hits });
  }
  return out;
}

// Queue: swipe a result row right to add it, left to remove it. The count sits in the pill at the bottom right.
const queue = createQueue();
mountQueueSheet(queue);
const clipOf = (row) => { const a = row.querySelector("a"); return a ? { v: a.dataset.v, t: Number(a.dataset.t), n: a.dataset.n, x: a.dataset.x } : null; };
attachSwipe($("#results"), {
  rowSelector: ".hit",
  itemOf: clipOf,
  rightEnabled: (it) => !queue.has(it.v, it.t),
  leftEnabled: (it) => queue.has(it.v, it.t),
  onRight: (it) => queue.add(it),
  onLeft: (it) => { const i = queue.items().findIndex((x) => x.v === it.v && x.t === Math.floor(it.t)); if (i >= 0) queue.remove(i); },
});
function fromHash() {
  const m = location.hash.match(/^#q=(.*)$/);
  if (m) { let q; try { q = decodeURIComponent(m[1]); } catch { return; } if (q === lastQ && $("#results").children.length) return; $("#q").value = q; lastQ = q; doSearch(q, true); }
}
addEventListener("hashchange", fromHash);
fromHash();
