// Browse: the topic tree with filter chips, a text filter and the shared watch queue.
import { createQueue, attachSwipe } from "./queue.js?v=7037108396";
import { mountQueueSheet } from "./queue-ui.js?v=7037108396";

const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const fmt = (sec) => { sec = Math.max(0, Math.floor(sec)); const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60; const p = (n) => String(n).padStart(2, "0"); return h ? h + ":" + p(m) + ":" + p(s) : m + ":" + p(s); };
const nf = new Intl.NumberFormat("en-US");
const slug = (s) => s.toLowerCase().replace(/&/g, " and ").replace(/\$/g, "usd ").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

const LABEL = {
  pre_revenue: "Pre-revenue", first_customers: "First customers", under_1m: "Under $1M", "1m_to_10m": "$1M to $10M", over_10m: "Over $10M",
  no_money: "No money", no_audience: "No audience", no_skills: "No skills", has_day_job: "Day job", no_team: "No team", none: "None",
  info_coaching: "Info and coaching", agency_services: "Agency and services", local_service: "Local service", ecommerce: "Ecommerce",
  software: "Software", brick_and_mortar: "Brick and mortar", b2b: "B2B",
  caller_qa: "Caller Q&A", teaching: "Teaching", business_audit: "Business audit", story: "Story", interview: "Interview", other: "Other",
};
// URL key, field in the data, heading, column of the bit mask in a clip row
const GROUPS = [
  { key: "stage", f: "stage", label: "Stage", col: 6 },
  { key: "constraint", f: "constraint", label: "Constraint", col: 7 },
  { key: "type", f: "business_type", label: "Business", col: 8 },
  { key: "format", f: "format", label: "Format", col: 9 },
];
const FW_COL = 10, FW_SHOW = 12, CLIP_PAGE = 10, CLIP_MORE = 20, AUTO_OPEN = 40;
const valLabel = (g, v) => (v === "any" ? (g.key === "stage" ? "Any stage" : "Any business") : LABEL[v] || v);

let D, V, C, FW, FWSLUG, HAY, NODES = [];
const state = { q: "", words: [], sel: {}, fw: new Set() };
for (const g of GROUPS) state.sel[g.key] = new Set();
const open = new Set();      // paths opened by hand
const shut = new Set();      // paths closed by hand while the auto-open is on
const shown = new Map();     // path -> number of the node's own clips shown
let fwQuery = "", fwAll = false, panelOpen = false;
let match = null;            // Uint8Array, 1 for each clip that passes everything

const queue = createQueue();
mountQueueSheet(queue);

// ---------- URL ----------
function readUrl() {
  const p = new URLSearchParams(location.search);
  state.q = p.get("q") || "";
  for (const g of GROUPS) {
    const ok = D.facets[g.f];
    state.sel[g.key] = new Set((p.get(g.key) || "").split(",").filter((v) => ok.includes(v)));
  }
  state.fw = new Set((p.get("fw") || "").split(",").map((s) => FWSLUG.get(s)).filter((i) => i != null));
  state.words = words(state.q);
}
function writeUrl() {
  const p = new URLSearchParams();
  if (state.q.trim()) p.set("q", state.q.trim());
  for (const g of GROUPS) if (state.sel[g.key].size) p.set(g.key, [...state.sel[g.key]].join(","));
  if (state.fw.size) p.set("fw", [...state.fw].map((i) => FW[i][1]).join(","));
  const s = p.toString().replace(/%2C/g, ",");
  history.replaceState(null, "", location.pathname + (s ? "?" + s : ""));
}
const words = (q) => q.toLowerCase().split(/\s+/).map((w) => w.replace(/^[^\w$]+|[^\w$]+$/g, "")).filter(Boolean);

// ---------- matching ----------
const groupMask = (g) => { const vals = D.facets[g.f]; let m = 0; for (const v of state.sel[g.key]) m |= 1 << vals.indexOf(v); return m; };
function passes(i, skip) {          // skip: a group key left out, for chip counts
  const c = C[i];
  for (const g of GROUPS) { if (g.key === skip) continue; const m = groupMask(g); if (m && !(c[g.col] & m)) return false; }
  if (skip !== "fw" && state.fw.size && !c[FW_COL].some((x) => state.fw.has(x))) return false;
  if (state.words.length) { const h = HAY[i]; for (const w of state.words) if (!h.includes(w)) return false; }
  return true;
}
const filtering = () => state.words.length > 0 || state.fw.size > 0 || GROUPS.some((g) => state.sel[g.key].size);
function compute() {
  match = new Uint8Array(C.length);
  let n = 0;
  for (let i = 0; i < C.length; i++) if (passes(i)) { match[i] = 1; n++; }
  return n;
}

// ---------- filter panel ----------
function chip(text, count, on, onClick) {
  const b = el("button", "fchip" + (on ? " on" : "") + (!count && !on ? " zero" : ""));
  b.type = "button"; b.setAttribute("aria-pressed", String(on));
  b.append(text); const c = el("span", "c", nf.format(count)); b.append(c);
  b.addEventListener("click", onClick);
  return b;
}
function renderPanel() {
  const panel = $("#panel");
  panel.hidden = !panelOpen;
  $("#ftoggle").setAttribute("aria-expanded", String(panelOpen));
  if (!panelOpen) return;
  const keepFocus = document.activeElement && document.activeElement.id === "fwq";
  const caret = keepFocus ? document.activeElement.selectionStart : 0;
  panel.replaceChildren();
  for (const g of GROUPS) {
    const counts = new Array(D.facets[g.f].length).fill(0);
    for (let i = 0; i < C.length; i++) if (passes(i, g.key)) { const m = C[i][g.col]; for (let b = 0; b < counts.length; b++) if (m & (1 << b)) counts[b]++; }
    const box = el("div", "fg"); box.dataset.group = g.key;
    box.append(el("div", "fgl", g.label));
    const row = el("div", "fchips");
    D.facets[g.f].forEach((v, b) => {
      const on = state.sel[g.key].has(v);
      const ch = chip(valLabel(g, v), counts[b], on, () => { const s = state.sel[g.key]; if (s.has(v)) s.delete(v); else s.add(v); changed(); });
      ch.dataset.v = v; row.append(ch);
    });
    box.append(row); panel.append(box);
  }
  // Frameworks: searchable
  const fc = new Map();
  for (let i = 0; i < C.length; i++) if (C[i][FW_COL].length && passes(i, "fw")) for (const x of C[i][FW_COL]) fc.set(x, (fc.get(x) || 0) + 1);
  const box = el("div", "fg"); box.dataset.group = "fw";
  box.append(el("div", "fgl", "Frameworks"));
  const inp = el("input"); inp.id = "fwq"; inp.type = "search"; inp.placeholder = "Find a framework"; inp.value = fwQuery;
  inp.autocapitalize = "none"; inp.autocomplete = "off"; inp.spellcheck = false; inp.setAttribute("aria-label", "Find a framework");
  inp.addEventListener("input", () => { fwQuery = inp.value; fwAll = false; renderPanel(); });
  box.append(inp);
  const row = el("div", "fchips");
  const fq = fwQuery.toLowerCase().replace(/[^a-z0-9$]+/g, " ").trim();
  const hit = (i) => !fq || FW[i][2].includes(fq);
  const sel = [...state.fw];
  const rest = FW.map((_, i) => i).filter((i) => !state.fw.has(i) && hit(i) && (fc.get(i) || 0) > 0)
    .sort((a, b) => (fc.get(b) || 0) - (fc.get(a) || 0) || FW[a][0].localeCompare(FW[b][0]));
  const list = sel.concat(fwAll ? rest : rest.slice(0, FW_SHOW));
  for (const i of list) {
    const ch = chip(FW[i][0], fc.get(i) || 0, state.fw.has(i), () => { if (state.fw.has(i)) state.fw.delete(i); else state.fw.add(i); changed(); });
    ch.dataset.fw = FW[i][1]; row.append(ch);
  }
  const more = rest.length - (fwAll ? rest.length : Math.min(rest.length, FW_SHOW));
  if (more > 0) { const b = el("button", "fmore", "Show " + nf.format(more) + " more"); b.type = "button"; b.addEventListener("click", () => { fwAll = true; renderPanel(); }); row.append(b); }
  box.append(row); panel.append(box);
  if (keepFocus) { const f = $("#fwq"); f.focus(); try { f.setSelectionRange(caret, caret); } catch {} }
}
function renderActive() {
  const box = $("#active"); box.replaceChildren();
  let n = 0;
  for (const g of GROUPS) for (const v of state.sel[g.key]) {
    n++; const b = el("button", "achip", valLabel(g, v)); b.type = "button"; b.setAttribute("aria-label", "Remove " + valLabel(g, v));
    b.addEventListener("click", () => { state.sel[g.key].delete(v); changed(); }); box.append(b);
  }
  for (const i of state.fw) {
    n++; const b = el("button", "achip", FW[i][0]); b.type = "button"; b.setAttribute("aria-label", "Remove " + FW[i][0]);
    b.addEventListener("click", () => { state.fw.delete(i); changed(); }); box.append(b);
  }
  const t = $("#ftoggle"); t.textContent = "Filters";
  if (n) t.append(el("span", "n", String(n)));
  $("#clear").hidden = !(n || state.q.trim());
}

// ---------- tree ----------
function prep(list, path, depth) {
  return list.map((n, k) => {
    const p = path ? path + "." + k : String(k);
    const kids = prep(n[2], p, depth + 1);
    const all = new Set(n[1]); for (const c of kids) for (const x of c.all) all.add(x);
    const node = { name: n[0], own: n[1], kids, path: p, depth, all: Int32Array.from(all) };
    NODES.push(node);
    return node;
  });
}
const countIn = (node) => { let n = 0; for (const x of node.all) n += match[x]; return n; };
let autoOpen = false;
const isOpen = (node) => (autoOpen ? !shut.has(node.path) : open.has(node.path));

function clipRow(i, depth) {
  const c = C[i], v = V[c[1]];
  const li = el("li", "clip"); li.style.setProperty("--d", String(depth));
  li.dataset.id = c[0];
  const a = el("a"); a.href = "https://youtu.be/" + encodeURIComponent(v[0]) + "?t=" + c[2];
  a.target = "_blank"; a.rel = "noopener"; a.draggable = false;
  a.dataset.v = v[0]; a.dataset.t = String(c[2]); a.dataset.n = v[1]; a.dataset.x = c[4].slice(0, 120);
  const m = el("div", "cm");
  m.append(el("span", "ts", fmt(c[2]) + (c[3] > c[2] ? "\u2013" + fmt(c[3]) : "")), el("span", "cv", v[1]));
  a.append(m, el("div", "ctl", c[4]));
  if (c[5]) a.append(el("div", "cs", c[5]));
  li.append(a);
  if (queue.has(v[0], c[2])) li.classList.add("inq");
  return li;
}
function nodeLi(node) {
  const li = el("li"); li.dataset.path = node.path;
  const b = el("button", "node"); b.type = "button"; b.style.setProperty("--d", String(node.depth));
  const o = isOpen(node);
  b.setAttribute("aria-expanded", String(o));
  b.append(el("span", "nm", node.name), el("span", "ct", nf.format(countIn(node))));
  b.addEventListener("click", () => {
    if (isOpen(node)) { open.delete(node.path); if (autoOpen) shut.add(node.path); }
    else { open.add(node.path); shut.delete(node.path); }
    const fresh = nodeLi(node); li.replaceWith(fresh);
  });
  li.append(b);
  if (o) li.append(...body(node));
  return li;
}
function body(node) {
  const out = [];
  const kids = node.kids.filter((k) => countIn(k) > 0);
  if (kids.length) { const ul = el("ul", "kids"); for (const k of kids) ul.append(nodeLi(k)); out.push(ul); }
  const own = node.own.filter((x) => match[x]);
  if (own.length) {
    const ul = el("ul", "clips");
    const n = Math.min(own.length, shown.get(node.path) || CLIP_PAGE);
    for (const x of own.slice(0, n)) ul.append(clipRow(x, node.depth + 1));
    out.push(ul);
    shown.set(node.path, n);
    if (own.length > n) out.push(rebuildMore(node, ul, own));
  }
  return out;
}
function rebuildMore(node, ul, own) {
  const n = shown.get(node.path);
  const more = Math.min(CLIP_MORE, own.length - n);
  const b = el("button", "cmore", "Show " + more + " more"); b.type = "button";
  b.addEventListener("click", () => {
    for (const x of own.slice(n, n + more)) ul.append(clipRow(x, node.depth + 1));
    shown.set(node.path, n + more);
    if (own.length > n + more) b.replaceWith(rebuildMore(node, ul, own)); else b.remove();
  });
  return b;
}
function renderTree(total) {
  const ul = $("#tree"); ul.replaceChildren();
  for (const n of ROOTS) if (countIn(n) > 0) ul.append(nodeLi(n));
  $("#empty").hidden = total > 0;
}

// ---------- updates ----------
let ROOTS;
function changed() {
  writeUrl();
  render();
}
function render() {
  const total = compute();
  const was = autoOpen;
  autoOpen = filtering() && total <= AUTO_OPEN;
  if (autoOpen !== was) shut.clear();
  shown.clear();
  $("#status").textContent = nf.format(total) + " clip" + (total === 1 ? "" : "s");
  renderActive();
  renderPanel();
  renderTree(total);
}
queue.subscribe(() => { for (const li of document.querySelectorAll(".clip")) { const a = li.querySelector("a"); li.classList.toggle("inq", queue.has(a.dataset.v, Number(a.dataset.t))); } });

const clipOf = (row) => { const a = row.querySelector("a"); return a ? { v: a.dataset.v, t: Number(a.dataset.t), n: a.dataset.n, x: a.dataset.x } : null; };
attachSwipe($("#tree"), {
  rowSelector: ".clip",
  itemOf: clipOf,
  rightEnabled: (it) => !queue.has(it.v, it.t),
  leftEnabled: (it) => queue.has(it.v, it.t),
  onRight: (it) => queue.add(it),
  onLeft: (it) => { const i = queue.items().findIndex((x) => x.v === it.v && x.t === Math.floor(it.t)); if (i >= 0) queue.remove(i); },
});

let qTimer = 0;
$("#q").addEventListener("input", (e) => { clearTimeout(qTimer); qTimer = setTimeout(() => { state.q = e.target.value; state.words = words(state.q); changed(); }, 160); });
$("#q").addEventListener("keydown", (e) => { if (e.key === "Enter") e.target.blur(); });
$("#ftoggle").addEventListener("click", () => { panelOpen = !panelOpen; renderPanel(); });
$("#clear").addEventListener("click", () => {
  state.q = ""; state.words = []; $("#q").value = ""; state.fw.clear(); for (const g of GROUPS) state.sel[g.key].clear();
  fwQuery = ""; fwAll = false; changed();
});

const res = await fetch("data.json?v=7037108396");
D = await res.json();
V = D.v; C = D.c;
const seen = new Map();
FW = D.fw.map((name) => { let s = slug(name) || "x"; if (seen.has(s)) { seen.set(s, seen.get(s) + 1); s += "-" + seen.get(s); } else seen.set(s, 1); return [name, s, name.toLowerCase().replace(/[^a-z0-9$]+/g, " ").trim()]; });
FWSLUG = new Map(FW.map((f, i) => [f[1], i]));
HAY = C.map((c) => (c[4] + " " + c[5] + " " + V[c[1]][1]).toLowerCase());
ROOTS = prep(D.t, "", 0);
readUrl();
$("#q").value = state.q;
if (GROUPS.some((g) => state.sel[g.key].size) || state.fw.size) panelOpen = false;
render();
document.documentElement.dataset.ready = "1";
