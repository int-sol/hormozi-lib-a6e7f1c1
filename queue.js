// Watch queue. No page markup in here, so the full site can reuse it.
//   createQueue({ storage })      the list, kept in localStorage
//   attachSwipe(root, opts)       swipe a row right to add it, left to remove it (Spotify style), with the strips behind it
//   playlistLinks(items)          watch_videos links, 50 videos at most in each
//   clipLink(item)                one clip, opening at its start second
// An item is { v: video id, t: start second, n: video title, x: short text }.

export const KEY = "hormozi-queue-v1";
export const MAX_ITEMS = 500;
export const PLAYLIST_MAX = 50;

const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k) }; };
const clean = (it) => {
  if (!it || typeof it.v !== "string" || !/^[\w-]{6,20}$/.test(it.v)) return null;
  const t = Math.max(0, Math.floor(Number(it.t)));
  if (!Number.isFinite(t)) return null;
  return { v: it.v, t, n: String(it.n || "").slice(0, 160), x: String(it.x || "").slice(0, 140) };
};

export function createQueue({ storage, key = KEY } = {}) {
  let store = storage;
  if (!store) { try { store = globalThis.localStorage; store.getItem(key); } catch { store = memoryStorage(); } }
  let items = [];
  const subs = new Set();
  const load = () => {
    try { const j = JSON.parse(store.getItem(key) || "null"); items = (Array.isArray(j?.items) ? j.items : []).map(clean).filter(Boolean).slice(0, MAX_ITEMS); } catch { items = []; }
  };
  const save = () => { try { store.setItem(key, JSON.stringify({ v: 1, items })); } catch { /* storage full or blocked: the list still works until the page closes */ } };
  const emit = () => { for (const f of subs) f(items); };
  load();
  const same = (a, b) => a.v === b.v && a.t === b.t;
  const api = {
    items: () => items.slice(),
    get count() { return items.length; },
    has: (v, t) => items.some((x) => x.v === v && x.t === Math.floor(t)),
    add(item) {
      const c = clean(item); if (!c || items.length >= MAX_ITEMS || items.some((x) => same(x, c))) return false;
      items = [...items, c]; save(); emit(); return true;
    },
    remove(i) { if (i < 0 || i >= items.length) return; items = items.filter((_, k) => k !== i); save(); emit(); },
    move(from, to) {
      if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return;
      const a = items.slice(); const [x] = a.splice(from, 1); a.splice(to, 0, x); items = a; save(); emit();
    },
    // Takes the new order as a list of old positions
    reorder(order) {
      if (order.length !== items.length || new Set(order).size !== items.length || order.some((i) => !(i >= 0 && i < items.length))) return false;
      items = order.map((i) => items[i]); save(); emit(); return true;
    },
    clear() { items = []; save(); emit(); },
    subscribe(f) { subs.add(f); return () => subs.delete(f); },
    reload() { load(); emit(); },
  };
  // Another tab changed the list
  try { globalThis.addEventListener?.("storage", (e) => { if (e.key === key) api.reload(); }); } catch { /* not in a page */ }
  return api;
}

export const clipLink = (it) => "https://youtu.be/" + encodeURIComponent(it.v) + "?t=" + Math.max(0, Math.floor(it.t));

// YouTube turns watch_videos?video_ids=a,b,c into a temporary playlist that starts each video at 0:00 and takes about 50.
export function playlistLinks(items, size = PLAYLIST_MAX) {
  const ids = [...new Set(items.map((x) => x.v))];
  const out = [];
  for (let i = 0; i < ids.length; i += size) {
    const part = ids.slice(i, i + size);
    out.push({ url: "https://www.youtube.com/watch_videos?video_ids=" + part.map(encodeURIComponent).join(","), count: part.length, from: i + 1, to: i + part.length });
  }
  return out;
}

const reducedMotion = () => { try { return matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; } };
export { reducedMotion };

const ICON = {
  add: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h13M4 12h13M4 18h8"/><path d="M18.5 14.5v6M15.5 17.5h6"/></svg>',
  remove: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M9.5 7V4.5h5V7M7 7l1 13h8l1-13"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
};

// The part of a row that slides, and the two strips behind it. Strips are made once per row.
export function prepareSwipeRow(row) {
  if (row.dataset.swReady) return;
  row.dataset.swReady = "1";
  row.classList.add("sw-row");
  for (const side of ["add", "remove"]) {
    const strip = document.createElement("div");
    strip.className = "sw-strip sw-" + side; strip.setAttribute("aria-hidden", "true");
    strip.innerHTML = '<span class="sw-ic sw-ic-main">' + ICON[side] + '</span><span class="sw-ic sw-ic-check">' + ICON.check + "</span>";
    row.prepend(strip);
  }
  const front = document.createElement("div");
  front.className = "sw-front";
  for (const n of [...row.childNodes]) if (!(n.nodeType === 1 && n.classList.contains("sw-strip"))) front.append(n);
  row.append(front);
}

// Spotify style swipe on rows. No hold: the gesture starts as soon as the movement is clearly sideways.
//   right past thresholdFraction of the row width  -> onRight(item, row)   (add to the queue)
//   left past the same point                       -> onLeft(item, row)    (remove from the queue)
// rightEnabled(item) / leftEnabled(item) say whether that direction does anything for this row.
// A direction that is not enabled only rubber-bands a little. A tap and a vertical swipe are left alone.
// commit: "spring"  the row springs back, the strip shows a check for a moment
//         "slide"   the row slides out to the left and collapses (queue view rows)
export function attachSwipe(root, { rowSelector, frontSelector = ".sw-front", itemOf, onRight, onLeft, rightEnabled = () => true, leftEnabled = () => true,
  commit = () => "spring", thresholdFraction = 0.32, slop = 8, ignoreSelector = ".qgrip", touchOnly = false }) {
  let st = null;
  let swallowUntil = 0;

  const rowAt = (target) => {
    if (!(target instanceof Element) || (ignoreSelector && target.closest(ignoreSelector))) return null;
    const r = target.closest(rowSelector); return r && root.contains(r) ? r : null;
  };
  const front = (row) => row.querySelector(frontSelector) || row;
  const strips = (row) => ({ add: row.querySelector(":scope > .sw-strip.sw-add"), remove: row.querySelector(":scope > .sw-strip.sw-remove") });
  const setX = (row, x) => { front(row).style.transform = x ? "translate3d(" + x.toFixed(1) + "px,0,0)" : ""; };

  // Resistance: follows the finger up to the threshold, then moves a third as far.
  const resist = (d, th) => (d <= th ? d : th + (d - th) * 0.33);
  const rubber = (d) => Math.sign(d) * Math.min(18, Math.abs(d) * 0.18);

  const paint = () => {
    const s = st, th = s.width * thresholdFraction;
    const dir = s.dx > 0 ? 1 : -1;
    const enabled = dir > 0 ? s.right : s.left;
    s.x = enabled ? dir * resist(Math.abs(s.dx), th) : rubber(s.dx);
    s.past = enabled && Math.abs(s.dx) >= th;
    setX(s.row, s.x);
    const sp = strips(s.row);
    for (const [el, on] of [[sp.add, dir > 0 && s.right], [sp.remove, dir < 0 && s.left]]) {
      if (!el) continue;
      const shown = on && Math.abs(s.x) > 1;
      el.style.opacity = shown ? String(Math.min(1, Math.abs(s.x) / (th * 0.6))) : "0";
      el.classList.toggle("sw-ready", shown && s.past);
    }
  };

  const clearStrips = (row, keepDone) => {
    const sp = strips(row);
    for (const el of [sp.add, sp.remove]) { if (!el) continue; el.classList.remove("sw-ready"); if (!keepDone) { el.classList.remove("sw-done"); el.style.opacity = ""; } }
  };

  const springBack = (row) => {
    const f = front(row);
    if (reducedMotion()) { f.style.transition = "none"; setX(row, 0); f.style.transition = ""; return; }
    f.classList.add("sw-spring");
    setX(row, 0);
    setTimeout(() => f.classList.remove("sw-spring"), 520);
  };

  const flash = (row, side) => {          // confirmation: the strip shows a check for a moment, then fades
    const el = strips(row)[side]; if (!el) return;
    el.style.opacity = "1"; el.classList.add("sw-done");
    setTimeout(() => { el.classList.remove("sw-done"); el.style.opacity = "0"; setTimeout(() => { el.style.opacity = ""; }, 300); }, 2500);
  };

  const slideOut = (row, done) => {
    const f = front(row);
    const finish = () => {
      if (reducedMotion()) { done(); return; }
      row.style.maxHeight = row.offsetHeight + "px"; row.style.overflow = "hidden";
      requestAnimationFrame(() => { row.classList.add("sw-collapse"); row.style.maxHeight = "0px"; row.style.marginTop = "0px"; row.style.marginBottom = "0px"; });
      setTimeout(done, 280);
    };
    if (reducedMotion()) { finish(); return; }
    f.classList.add("sw-spring");
    f.style.transform = "translate3d(-100%,0,0)";
    setTimeout(finish, 220);
  };

  const begin = (row, x, y, id) => {
    prepareSwipeRow(row);
    const it = itemOf(row);
    st = { row, x0: x, y0: y, dx: 0, x: 0, lock: null, kind: id, past: false, width: row.getBoundingClientRect().width || 1, it,
      right: !!it && !!onRight && rightEnabled(it), left: !!it && !!onLeft && leftEnabled(it) };
  };
  const move = (x, y, ev) => {
    if (!st) return;
    const dx = x - st.x0, dy = y - st.y0;
    if (!st.lock) {
      if (Math.abs(dx) < slop && Math.abs(dy) < slop) return;
      if (Math.abs(dx) > Math.abs(dy) * 1.2) { st.lock = "h"; st.row.classList.add("sw-active"); }
      else { st.lock = "v"; st = null; return; }            // vertical: the page scrolls as usual
    }
    if (ev && ev.cancelable) ev.preventDefault();
    st.dx = dx;
    paint();
  };
  const end = (ev, cancelled) => {
    if (!st) return;
    const s = st; st = null;
    if (s.lock !== "h") return;
    swallowUntil = Date.now() + 500;
    if (ev && ev.cancelable) ev.preventDefault();
    s.row.classList.remove("sw-active");
    const side = s.dx > 0 ? "add" : "remove";
    if (!cancelled && s.past) {
      if (commit(s.it, side) === "slide" && side === "remove") { clearStrips(s.row, true); slideOut(s.row, () => onLeft(s.it, s.row)); return; }
      clearStrips(s.row, true);
      springBack(s.row);
      flash(s.row, side);
      if (side === "add") onRight(s.it, s.row); else onLeft(s.it, s.row);
    } else { clearStrips(s.row); springBack(s.row); }
  };

  // Touch is followed with touch events, not pointer events: Chrome and Safari can fire pointercancel in the middle of a
  // sideways touch (seen in headless Chrome on the second swipe of a row) while touchmove keeps coming.
  // touchend is not always delivered on iOS, and a stale touch id would then make later touches be ignored.
  // A new touchstart therefore settles an unfinished gesture first, and the end is also recognised when the last finger lifts.
  const endTouch = (e) => {
    if (st?.kind !== "touch") return false;
    if (touchById(e.changedTouches)) return true;
    return e.touches.length === 0;
  };
  let touchId = null;
  const touchById = (list) => { for (const t of list) if (t.identifier === touchId) return t; return null; };
  root.addEventListener("touchstart", (e) => {
    if (st?.kind === "touch") end(null, true);
    if (e.touches.length !== 1) { st = null; touchId = null; return; }
    const row = rowAt(e.target); if (!row) return;
    touchId = e.touches[0].identifier;
    begin(row, e.touches[0].clientX, e.touches[0].clientY, "touch");
  }, { passive: true });
  addEventListener("touchmove", (e) => { const t = st?.kind === "touch" && touchById(e.touches); if (t) move(t.clientX, t.clientY, e); }, { passive: false });
  addEventListener("touchend", (e) => { if (endTouch(e)) { end(e, false); touchId = null; } }, { passive: false });
  addEventListener("touchcancel", (e) => { if (endTouch(e)) { end(e, true); touchId = null; } });

  // Mouse and pen
  if (!touchOnly) root.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "touch" || (e.pointerType === "mouse" && e.button !== 0)) return;
    const row = rowAt(e.target); if (!row) return;
    begin(row, e.clientX, e.clientY, "mouse");
    st.pid = e.pointerId;
  });
  addEventListener("pointermove", (e) => { if (st?.kind === "mouse" && e.pointerId === st.pid) move(e.clientX, e.clientY, e); });
  addEventListener("pointerup", (e) => { if (st?.kind === "mouse" && e.pointerId === st.pid) end(e, false); });
  addEventListener("pointercancel", (e) => { if (st?.kind === "mouse" && e.pointerId === st.pid) end(e, true); });

  root.addEventListener("click", (e) => { if (Date.now() < swallowUntil && rowAt(e.target)) { e.preventDefault(); e.stopPropagation(); } }, true);
  root.addEventListener("dragstart", (e) => { if (rowAt(e.target)) e.preventDefault(); });
  return { cancel: () => { st = null; } };
}
