// Shared by the search page and the browse page: the filter chip groups (topics, stage, constraint, business, format,
// frameworks), their state in the URL query, the OR-within / AND-across rule, chip counts, and the wrapping chip rows
// that collapse to two rows with a "+N more" chip.
//
// A group: { key, label, searchable?, chips: [{ id, name }] }. key is the URL query parameter (?stage=pre_revenue,under_1m).
// A hit (or clip) carries, per group, a bitmask of the chips it belongs to. masks = { key: bitmask }.
// Several chips in a group can be on: the hit shows if it carries any of them. It must pass every group.
// With nothing selected in a group, that group lets everything through.

export const slugify = (s) => s.toLowerCase().replace(/&/g, " and ").replace(/\$/g, "usd ").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
// Order of the values and their labels, the same on both pages.
export const FACETS = {
  stage: ["pre_revenue", "first_customers", "under_1m", "1m_to_10m", "over_10m", "any"],
  constraint: ["no_money", "no_audience", "no_skills", "has_day_job", "no_team", "none"],
  business_type: ["info_coaching", "agency_services", "local_service", "ecommerce", "software", "brick_and_mortar", "b2b", "any"],
  format: ["caller_qa", "teaching", "business_audit", "story", "interview", "other"],
};
// URL key for each facet field
export const FACET_KEYS = { stage: "stage", constraint: "constraint", business_type: "type", format: "format" };
const LABEL = {
  pre_revenue: "Pre-revenue", first_customers: "First customers", under_1m: "Under $1M", "1m_to_10m": "$1M to $10M", over_10m: "Over $10M",
  no_money: "No money", no_audience: "No audience", no_skills: "No skills", has_day_job: "Day job", no_team: "No team", none: "None",
  info_coaching: "Info and coaching", agency_services: "Agency and services", local_service: "Local service", ecommerce: "Ecommerce",
  software: "Software", brick_and_mortar: "Brick and mortar", b2b: "B2B",
  caller_qa: "Caller Q&A", teaching: "Teaching", business_audit: "Business audit", story: "Story", interview: "Interview", other: "Other",
};
export const facetLabel = (field, v) => (v === "any" ? (field === "stage" ? "Any stage" : "Any business") : LABEL[v] || v);
export const facetGroups = () => Object.keys(FACETS).map((f) => ({ key: FACET_KEYS[f], field: f, label: { stage: "Stage", constraint: "Constraint", business_type: "Business", format: "Format" }[f],
  chips: FACETS[f].map((v, i) => ({ id: v, name: facetLabel(f, v), bit: 2 ** i })) }));

// Source (channel) filter: Hormozi's own channel or MoreMozi. Every clip carries bit 1 or 2 in m.src.
export const sourceGroup = () => ({ key: "src", label: "Source", chips: [{ id: "hormozi", name: "Hormozi", bit: 1 }, { id: "moremozi", name: "MoreMozi", bit: 2 }] });

// Framework names -> URL slugs, unique, in the given order (clip count, most first).
export function frameworkSlugs(names) {
  const seen = new Map(), out = [];
  for (const n of names) {
    let s = slugify(n) || "x";
    if (seen.has(s)) { seen.set(s, seen.get(s) + 1); s += "-" + seen.get(s); } else seen.set(s, 1);
    out.push(s);
  }
  return out;
}
export const frameworkGroup = (names) => { const sl = frameworkSlugs(names); return { key: "fw", label: "Frameworks", searchable: true, chips: names.map((n, i) => ({ id: sl[i], name: n, bit: i })) }; };

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const nf = new Intl.NumberFormat("en-US");
const norm = (s) => s.toLowerCase().replace(/[^a-z0-9$]+/g, " ").trim();

// ---------- URL ----------
export function readState(search, groups) {
  const p = new URLSearchParams(search), out = {};
  for (const g of groups) {
    const ok = new Set(g.chips.map((c) => c.id));
    out[g.key] = (p.get(g.key) || "").split(",").map((s) => s.trim()).filter((s) => ok.has(s));
  }
  return out;
}
// Sets the groups' parameters in the query, keeps every other parameter (for example a search's own keys).
export function writeState(search, state, keys) {
  const p = new URLSearchParams(search);
  for (const k of keys) { const ids = state[k] || []; if (ids.length) p.set(k, ids.join(",")); else p.delete(k); }
  const s = p.toString().replace(/%2C/g, ",");
  return s ? "?" + s : "";
}

// ---------- rule ----------
// state: { key: [ids] }. skip: a group left out (for the counts of that group's chips).
export function passes(masks, state, bitOf, skip) {
  for (const [key, ids] of Object.entries(state)) {
    if (key === skip || !ids.length) continue;
    let want = 0;
    for (const id of ids) want |= bitOf(key, id);
    const m = masks[key];
    // A list of chip indexes (frameworks, too many for a bitmask) or a bitmask.
    if (Array.isArray(m)) { if (!ids.some((id) => m.includes(bitOf(key, id)))) return false; }
    else if (!((m || 0) & want)) return false;
  }
  return true;
}

// ---------- chips ----------
// createFilterChips(host, groups, { onChange, rows = 2 })
// groups can be set later with setGroups. Each group is a wrapping row of chips, collapsed to "rows" rows with a final
// "+N more" chip; expanding shows every chip and ends with "Show less". Selected chips are never hidden while collapsed:
// they move to the front of their group.
export function createFilterChips(host, groups, { onChange, rows = 2 } = {}) {
  let selected = new Map();
  let counts = null;            // { key: Map(id -> n) } or null for no counts
  const expanded = new Set();
  const searches = new Map();   // key -> text
  let bits = new Map();
  const groupEls = new Map();

  function setGroups(gs) {
    groups = gs;
    for (const g of groups) if (!selected.has(g.key)) selected.set(g.key, new Set());
    bits = new Map();
    for (const g of groups) g.chips.forEach((c, i) => bits.set(g.key + "\u0000" + c.id, c.bit ?? 2 ** i));
    build();
  }
  const bitOf = (key, id) => bits.get(key + "\u0000" + id) || 0;

  function chipButton(g, c) {
    const on = selected.get(g.key).has(c.id);
    const b = el("button", "fchip tchip" + (on ? " on" : ""));
    b.type = "button"; b.dataset.group = g.key; b.dataset.id = c.id;
    b.setAttribute("aria-pressed", String(on));
    b.append(el("span", "l", c.name));
    const n = counts?.[g.key]?.get(c.id);
    if (n != null) { b.append(el("span", "c", nf.format(n))); if (!n && !on) b.classList.add("zero"); }
    b.addEventListener("click", () => {
      const s = selected.get(g.key);
      if (s.has(c.id)) s.delete(c.id); else s.add(c.id);
      onChange && onChange();
    });
    return b;
  }

  function build() {
    const keep = document.activeElement && host.contains(document.activeElement) && document.activeElement.dataset.fwsearch;
    const caret = keep ? document.activeElement.selectionStart : 0;
    host.replaceChildren();
    groupEls.clear();
    for (const g of groups) {
      const box = el("div", "fg"); box.dataset.group = g.key;
      box.setAttribute("role", "group"); box.setAttribute("aria-label", g.label || g.key);
      if (g.label) box.append(el("div", "fgl", g.label));
      if (g.searchable) {
        const inp = el("input", "fwq"); inp.type = "search"; inp.placeholder = "Find a framework"; inp.value = searches.get(g.key) || "";
        inp.autocapitalize = "none"; inp.autocomplete = "off"; inp.spellcheck = false; inp.dataset.fwsearch = g.key;
        inp.setAttribute("aria-label", "Find a framework");
        inp.addEventListener("input", () => { searches.set(g.key, inp.value); fill(g); });
        box.append(inp);
      }
      const row = el("div", "fchips");
      box.append(row);
      host.append(box);
      groupEls.set(g.key, { box, row });
    }
    layout();
    if (keep) { const f = host.querySelector('[data-fwsearch="' + keep + '"]'); if (f) { f.focus(); try { f.setSelectionRange(caret, caret); } catch {} } }
  }

  function fill(g) {
    const { row } = groupEls.get(g.key);
    row.replaceChildren();
    const sel = selected.get(g.key);
    const q = norm(searches.get(g.key) || "");
    const hit = (c) => !q || norm(c.name).includes(q);
    const chosen = g.chips.filter((c) => sel.has(c.id));
    let rest = g.chips.filter((c) => !sel.has(c.id) && hit(c));
    if (g.searchable && counts) {
      const n = (c) => counts[g.key]?.get(c.id) || 0;
      rest = rest.filter((c) => n(c) > 0 || q).sort((a, b) => n(b) - n(a));
    }
    for (const c of chosen.concat(rest)) row.append(chipButton(g, c));
    clamp(g);
  }

  // Rows by vertical position; items within 6 px count as one row (chips and the "+N more" chip differ slightly in height).
  const rowCount = (row) => {
    const tops = [...row.children].filter((k) => !k.hidden).map((k) => k.offsetTop).sort((a, b) => a - b);
    let n = 0, last = -1e9;
    for (const t of tops) if (t - last > 6) { n++; last = t; }
    return n;
  };

  // Collapsed: keep the longest prefix of chips such that the chips plus the "+N more" chip fit in "rows" rows.
  function clamp(g) {
    const { row } = groupEls.get(g.key);
    for (const m of row.querySelectorAll(".fmore")) m.remove();
    const chips = [...row.children];
    for (const c of chips) c.hidden = false;
    if (expanded.has(g.key)) {
      if (rowCount(row) > rows) {
        const less = el("button", "fmore", "Show less"); less.type = "button";
        less.addEventListener("click", () => { expanded.delete(g.key); fill(g); });
        row.append(less);
      }
      return;
    }
    if (rowCount(row) <= rows) return;
    const more = el("button", "fmore fmore-chip"); more.type = "button";
    row.append(more);
    let lo = 0, hi = chips.length;       // largest k with chips[0..k) + more within rows
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      chips.forEach((c, i) => { c.hidden = i >= mid; });
      more.textContent = "+" + (chips.length - mid) + " more";
      if (rowCount(row) <= rows) lo = mid; else hi = mid - 1;
    }
    // Never hide a selected chip: selected chips are at the front, so if lo is short of them, show them all.
    const nSel = g.chips.filter((c) => selected.get(g.key).has(c.id)).length;
    const k = Math.max(lo, Math.min(nSel, chips.length));
    chips.forEach((c, i) => { c.hidden = i >= k; });
    more.textContent = "+" + (chips.length - k) + " more";
    if (k >= chips.length) { more.remove(); return; }
    more.addEventListener("click", () => { expanded.add(g.key); fill(g); });
  }

  function layout() { for (const g of groups) if (groupEls.has(g.key)) fill(g); }

  let rt = 0;
  addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(layout, 120); });

  setGroups(groups);

  return {
    setGroups,
    bitOf,
    keys: () => groups.map((g) => g.key),
    selected: (key) => new Set(selected.get(key) || []),
    anySelected: () => [...selected.values()].some((s) => s.size > 0),
    countSelected: () => [...selected.values()].reduce((a, s) => a + s.size, 0),
    state: () => Object.fromEntries([...selected].map(([k, s]) => [k, [...s]])),
    setAll(state) {
      for (const g of groups) {
        const ids = new Set((state && state[g.key]) || []);
        selected.set(g.key, new Set(g.chips.filter((c) => ids.has(c.id)).map((c) => c.id)));
      }
      layout();
    },
    toggle(key, id) { const s = selected.get(key); if (s.has(id)) s.delete(id); else s.add(id); layout(); },
    clearAll() { for (const s of selected.values()) s.clear(); layout(); },
    setCounts(c) { counts = c; layout(); },
    relayout: layout,
  };
}
