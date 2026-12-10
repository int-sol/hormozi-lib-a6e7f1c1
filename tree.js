// The topic tree (browse view), shown while the search box is empty.
// createTree(host, { queue, passes })   passes(masks, skip) says whether a clip passes the chips.
// Data: browse.json = { v: videos, c: clips, t: tree }. Clip: [id, video index, start, end, title, summary, topic, stage,
// constraint, business, format, [frameworks]]. Tree node: [name, own clip indexes, children].
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const fmt = (sec) => { sec = Math.max(0, Math.floor(sec)); const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60; const p = (n) => String(n).padStart(2, "0"); return h ? h + ":" + p(m) + ":" + p(s) : m + ":" + p(s); };
const nf = new Intl.NumberFormat("en-US");
const CLIP_PAGE = 10, CLIP_MORE = 20, AUTO_OPEN = 40;

export function createTree(host, { queue, passes, statusEl, emptyEl }) {
  let V = [], C = [], ROOTS = [], NODES = [];
  let match = new Uint8Array(0);
  const open = new Set();
  const shut = new Set();
  const shown = new Map();
  let autoOpen = false;
  let loaded = false;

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
  function load(D) {
    V = D.v; C = D.c;
    ROOTS = prep(D.t, "", 0);
    loaded = true;
  }
  const masksOf = (i) => { const c = C[i]; return { topic: c[6], stage: c[7], constraint: c[8], type: c[9], format: c[10], fw: c[11] }; };

  const countIn = (node) => { let n = 0; for (const x of node.all) n += match[x]; return n; };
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
    b.setAttribute("aria-expanded", String(isOpen(node)));
    b.append(el("span", "nm", node.name), el("span", "ct", nf.format(countIn(node))));
    b.addEventListener("click", () => {
      if (isOpen(node)) { open.delete(node.path); if (autoOpen) shut.add(node.path); }
      else { open.add(node.path); shut.delete(node.path); }
      li.replaceWith(nodeLi(node));
    });
    li.append(b);
    if (isOpen(node)) li.append(...body(node));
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

  // Chip counts over the clips, leaving out one group at a time. keys: group keys; chipsOf(key): chips with bit.
  function chipCounts(keys, chipsOf) {
    const counts = {};
    for (const k of keys) counts[k] = new Map();
    for (let i = 0; i < C.length; i++) {
      const m = masksOf(i);
      for (const key of keys) {
        if (!passes(m, key)) continue;
        const dst = counts[key];
        if (key === "fw") { for (const x of m.fw) { const c = chipsOf("fw")[x]; if (c) dst.set(c.id, (dst.get(c.id) || 0) + 1); } }
        else for (const c of chipsOf(key)) if ((m[key] || 0) & c.bit) dst.set(c.id, (dst.get(c.id) || 0) + 1);
      }
    }
    return counts;
  }

  function render(filtering) {
    if (!loaded) return 0;
    match = new Uint8Array(C.length);
    let total = 0;
    for (let i = 0; i < C.length; i++) if (passes(masksOf(i))) { match[i] = 1; total++; }
    const was = autoOpen;
    autoOpen = filtering && total <= AUTO_OPEN;
    if (autoOpen !== was) shut.clear();
    shown.clear();
    host.replaceChildren();
    for (const n of ROOTS) if (countIn(n) > 0) host.append(nodeLi(n));
    emptyEl.hidden = total > 0;
    if (statusEl) statusEl.textContent = nf.format(total) + " clip" + (total === 1 ? "" : "s");
    return total;
  }
  queue.subscribe(() => { for (const li of host.querySelectorAll(".clip")) { const a = li.querySelector("a"); li.classList.toggle("inq", queue.has(a.dataset.v, Number(a.dataset.t))); } });

  return { load, render, chipCounts, get loaded() { return loaded; }, clips: () => C };
}
