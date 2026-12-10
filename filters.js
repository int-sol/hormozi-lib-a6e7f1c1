// Toggle chips for filtering search hits, and their state in the URL query.
// A group is { key, chips: [{ id, name }] }. key is the URL query parameter (?topic=sales,pricing).
// Several chips in a group can be on. A hit shows if it carries any selected chip of the group, and it must pass every group.
// With nothing selected, everything shows. Hits that carry no chip of a group show only while that group has nothing selected.
// More groups (stage, constraint, business type, frameworks, format) can be added by passing more groups to createChipBar.

export const slugify = (s) => s.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export function createChipBar(host, groups, { onChange } = {}) {
  const selected = new Map(groups.map((g) => [g.key, new Set()]));
  const buttons = new Map();
  host.replaceChildren();
  for (const g of groups) {
    const row = document.createElement("div");
    row.className = "chiprow"; row.dataset.group = g.key;
    row.setAttribute("role", "group"); row.setAttribute("aria-label", g.label || g.key);
    for (const c of g.chips) {
      const b = document.createElement("button");
      b.type = "button"; b.className = "tchip"; b.textContent = c.name;
      b.dataset.group = g.key; b.dataset.id = c.id;
      b.setAttribute("aria-pressed", "false");
      b.addEventListener("click", () => {
        const s = selected.get(g.key);
        if (s.has(c.id)) s.delete(c.id); else s.add(c.id);
        paint();
        onChange && onChange();
      });
      row.append(b);
      buttons.set(g.key + "\u0000" + c.id, b);
    }
    host.append(row);
  }
  function paint() {
    for (const g of groups) for (const c of g.chips) {
      const on = selected.get(g.key).has(c.id);
      const b = buttons.get(g.key + "\u0000" + c.id);
      b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on));
    }
  }
  return {
    selected: (key) => new Set(selected.get(key) || []),
    anySelected: () => [...selected.values()].some((s) => s.size > 0),
    // Replace the selection of every group from { key: [ids] }. Unknown ids are dropped.
    setAll(state) {
      for (const g of groups) {
        const ids = new Set((state && state[g.key]) || []);
        selected.set(g.key, new Set(g.chips.filter((c) => ids.has(c.id)).map((c) => c.id)));
      }
      paint();
    },
    state: () => Object.fromEntries([...selected].map(([k, s]) => [k, [...s]])),
  };
}

// URL query <-> { key: [ids] }
export function readState(search, keys) {
  const p = new URLSearchParams(search), out = {};
  for (const k of keys) { const v = p.get(k); if (v) out[k] = v.split(",").map((s) => s.trim()).filter(Boolean); }
  return out;
}
export function writeState(search, state, keys) {
  const p = new URLSearchParams(search);
  for (const k of keys) { const ids = state[k] || []; if (ids.length) p.set(k, ids.join(",")); else p.delete(k); }
  const s = p.toString();
  return s ? "?" + s : "";
}

// masks: for one hit, { key: bitmask } saying which chips of each group it carries. bitOf(group, chipId) gives the bit.
// Returns true if the hit passes every group.
export function passes(masks, state, bitOf) {
  for (const [key, ids] of Object.entries(state)) {
    if (!ids.length) continue;
    let want = 0;
    for (const id of ids) want |= bitOf(key, id);
    if (!((masks[key] || 0) & want)) return false;
  }
  return true;
}
