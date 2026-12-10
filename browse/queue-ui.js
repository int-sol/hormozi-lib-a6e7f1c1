// The queue as a collapsed pill at the bottom right that pulls up into a bottom sheet.
// mountQueueSheet(queue)  adds the pill and the sheet to the page. Needs queue.js and the .qs* and .sw* rules in style.css.
//   collapsed: a small pill, bottom right, showing the count. Hidden while the queue is empty.
//   expanded:  a sheet over the results with the list (swipe left removes, grip reorders), Play on YouTube, Step through, Clear.
//   tap the pill to open, drag it up to pull the sheet up, drag the sheet's top down or tap outside to close.
import { clipLink, playlistLinks, attachSwipe, reducedMotion } from "./queue.js?v=7037108396";

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const fmt = (sec) => { sec = Math.max(0, Math.floor(sec)); const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60; const p = (n) => String(n).padStart(2, "0"); return h ? h + ":" + p(m) + ":" + p(s) : m + ":" + p(s); };

export function mountQueueSheet(queue) {
  let step = 0;            // next clip for Step through
  let expanded = false;
  let lastCount = queue.count;

  const root = el("div", "qs");
  const scrim = el("div", "qs-scrim");
  const sheet = el("section", "qs-sheet");
  sheet.setAttribute("role", "dialog"); sheet.setAttribute("aria-label", "Queue"); sheet.setAttribute("aria-modal", "false");
  const head = el("div", "qs-head");
  const grab = el("div", "qs-grab"); grab.setAttribute("aria-hidden", "true");
  const title = el("h2", "qtitle", "Queue");
  const close = el("button", "qtext qs-close", "Close"); close.type = "button";
  head.append(grab, title, close);
  const actions = el("div", "qactions");
  const list = el("ol", "qlist");
  const note = el("p", "qnote");
  sheet.append(head, actions, list, note);
  const pill = el("button", "qs-pill"); pill.type = "button";
  pill.setAttribute("aria-expanded", "false");
  const edge = el("button", "qs-edge"); edge.type = "button";
  edge.setAttribute("aria-label", "Show the queue button");
  edge.append(el("span", "qs-edge-bar"));
  root.append(scrim, sheet, pill, edge);
  document.body.append(root);

  // Docked: the collapsed pill is pushed off the right edge and only a thin handle stays, like the Samsung edge panel.
  const DOCK_KEY = "hormozi-queue-docked";
  let docked = false;
  try { docked = localStorage.getItem(DOCK_KEY) === "1"; } catch { /* no storage */ }
  const setDocked = (on) => {
    docked = on;
    root.classList.toggle("qs-docked", on);
    pill.style.transform = "";
    try { localStorage.setItem(DOCK_KEY, on ? "1" : "0"); } catch { /* no storage */ }
  };
  root.classList.toggle("qs-docked", docked);

  const sheetH = () => sheet.offsetHeight || 1;
  let curY = 0;
  // y: 0 open, sheetH closed. Set directly while dragging, with a transition when snapping.
  const place = (y, animate) => {
    sheet.style.transition = animate && !reducedMotion() ? "" : "none";
    curY = Math.max(0, y);
    sheet.style.transform = "translate3d(0," + curY.toFixed(1) + "px,0)";
    const p = 1 - Math.min(1, Math.max(0, y) / sheetH());
    scrim.style.transition = animate && !reducedMotion() ? "" : "none";
    scrim.style.opacity = String(p);
  };
  function setExpanded(on, animate = true) {
    expanded = on;
    root.classList.toggle("qs-open", on);
    pill.setAttribute("aria-expanded", String(on));
    place(on ? 0 : sheetH() + 40, animate);
    scrim.style.pointerEvents = on ? "auto" : "none";
    if (!on && document.activeElement && sheet.contains(document.activeElement)) pill.focus({ preventScroll: true });
  }

  function pulsePill() {
    const target = docked ? edge : pill;
    if (reducedMotion() || pill.hidden) return;
    target.classList.remove("qs-pulse"); void target.offsetWidth; target.classList.add("qs-pulse");
    setTimeout(() => target.classList.remove("qs-pulse"), 600);
  }

  function renderList() {
    const items = queue.items();
    title.textContent = items.length ? "Queue, " + items.length + (items.length === 1 ? " clip" : " clips") : "Queue";
    if (step >= items.length) step = 0;
    actions.replaceChildren(); list.replaceChildren();
    if (!items.length) { note.textContent = "The queue is empty. Swipe a result right to add it."; return; }
    note.textContent = "Play on YouTube makes a temporary playlist. Every video in it starts at the beginning. Step through opens each clip at its own start time. Swipe a clip left to remove it.";
    const links = playlistLinks(items);
    for (const l of links) {
      const a = el("a", "qbtn", links.length === 1 ? "Play on YouTube" : "Play on YouTube, videos " + l.from + " to " + l.to);
      a.href = l.url; a.target = "_blank"; a.rel = "noopener"; actions.append(a);
    }
    const next = el("a", "qbtn", step === 0 ? "Step through" : "Next clip, " + (step + 1) + " of " + items.length);
    next.href = clipLink(items[step]); next.target = "_blank"; next.rel = "noopener";
    next.addEventListener("click", () => setTimeout(() => { step = (step + 1) % queue.count; renderList(); }, 0));
    actions.append(next);
    if (step > 0) { const restart = el("button", "qtext", "Start over"); restart.type = "button"; restart.addEventListener("click", () => { step = 0; renderList(); }); actions.append(restart); }
    const clear = el("button", "qtext", "Clear"); clear.type = "button";
    clear.addEventListener("click", () => { if (clear.dataset.sure) { step = 0; queue.clear(); } else { clear.dataset.sure = "1"; clear.textContent = "Clear all " + items.length + "?"; setTimeout(() => { if (clear.isConnected) { delete clear.dataset.sure; clear.textContent = "Clear"; } }, 4000); } });
    actions.append(clear);

    items.forEach((it, i) => {
      const li = el("li", "qrow"); li.dataset.i = String(i);
      const grip = el("span", "qgrip"); grip.setAttribute("aria-label", "Drag to reorder"); grip.setAttribute("role", "img");
      const body = el("a", "qbody"); body.href = clipLink(it); body.target = "_blank"; body.rel = "noopener"; body.draggable = false;
      body.append(el("span", "qt", it.n || it.v), el("span", "qm", fmt(it.t) + (it.x ? "  " + it.x : "")));
      li.append(grip, body);
      attachGripDrag(grip, li);
      list.append(li);
    });
  }

  function sync() {
    const n = queue.count;
    pill.hidden = n === 0;
    pill.textContent = "Queue (" + n + ")";
    document.body.classList.toggle("has-pill", n > 0);
    if (n !== lastCount) { pulsePill(); lastCount = n; }
    renderList();
  }

  // Reorder: drag the grip up or down. The row follows the finger and the new order is saved on release.
  function attachGripDrag(grip, row) {
    grip.addEventListener("pointerdown", (e) => {
      if (e.button) return;
      e.preventDefault();
      const rows = () => [...list.children];
      const grabY = e.clientY - row.getBoundingClientRect().top;
      let moved = false;
      row.classList.add("qdrag");
      const place2 = (y) => {
        for (let guard = 0; guard < 50; guard++) {
          row.style.transform = "";
          const rs = rows(), idx = rs.indexOf(row), h = row.offsetHeight, mid = y - grabY + h / 2;
          const prev = rs[idx - 1], nxt = rs[idx + 1];
          if (prev && mid < prev.getBoundingClientRect().top + prev.offsetHeight / 2) list.insertBefore(row, prev);
          else if (nxt && mid > nxt.getBoundingClientRect().top + nxt.offsetHeight / 2) list.insertBefore(nxt, row);
          else break;
        }
        row.style.transform = "";
        row.style.transform = "translateY(" + (y - grabY - row.getBoundingClientRect().top) + "px)";
      };
      const pid = e.pointerId;
      const track = (ev) => { if (ev.pointerId !== pid) return; moved = true; place2(ev.clientY); };
      const done = (ev) => {
        if (ev.pointerId !== pid) return;
        removeEventListener("pointermove", track, true); removeEventListener("pointerup", done, true); removeEventListener("pointercancel", done, true);
        row.classList.remove("qdrag"); row.style.transform = "";
        if (!moved || ev.type === "pointercancel") { renderList(); return; }
        const order = rows().map((r) => Number(r.dataset.i));
        if (!queue.reorder(order)) renderList();
      };
      addEventListener("pointermove", track, true); addEventListener("pointerup", done, true); addEventListener("pointercancel", done, true);
    });
  }

  // Swipe a queue row left to remove it. The row slides out and collapses, then the clip leaves the list.
  attachSwipe(list, {
    rowSelector: ".qrow",
    itemOf: (row) => queue.items()[Number(row.dataset.i)] || null,
    rightEnabled: () => false,
    leftEnabled: () => true,
    onRight: () => {},
    commit: () => "slide",
    onLeft: (it) => { const i = queue.items().findIndex((x) => x.v === it.v && x.t === it.t); if (i >= 0) queue.remove(i); },
  });

  // Sheet drag: on the pill (pull up), and on the sheet's top bar (pull down). Vertical only.
  function dragSheet(handle, { tapToggles, canDock = false }) {
    handle.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      const pid = e.pointerId, y0 = e.clientY, x0 = e.clientX, H = sheetH();
      const startY = expanded ? 0 : H + 40;
      let moved = false, lastY = y0, lastT = performance.now(), vy = 0, axis = null, dx = 0;
      if (expanded || !pill.hidden) root.classList.add("qs-dragging");
      const track = (ev) => {
        if (ev.pointerId !== pid) return;
        const dy = ev.clientY - y0; dx = ev.clientX - x0;
        if (!axis) {
          if (Math.abs(dy) < 6 && Math.abs(dx) < 6) return;
          axis = canDock && !expanded && Math.abs(dx) > Math.abs(dy) * 1.2 ? "x" : "y";
          moved = true;
        }
        const now = performance.now(); vy = (ev.clientY - lastY) / Math.max(1, now - lastT); lastY = ev.clientY; lastT = now;
        if (axis === "x") { pill.style.transition = "none"; pill.style.transform = "translate3d(" + dx.toFixed(1) + "px,0,0)"; return; }
        place(startY + dy, false);
      };
      const done = (ev) => {
        if (ev.pointerId !== pid) return;
        removeEventListener("pointermove", track, true); removeEventListener("pointerup", done, true); removeEventListener("pointercancel", done, true);
        root.classList.remove("qs-dragging");
        if (axis === "x") {
          pill.style.transition = "";
          // either direction, past 40 px or a fifth of the pill: dock it
          if (ev.type !== "pointercancel" && Math.abs(dx) >= Math.max(40, pill.offsetWidth * 0.2)) setDocked(true);
          else pill.style.transform = "";
          return;
        }
        if (!moved) { if (tapToggles && ev.type !== "pointercancel") setExpanded(!expanded); else setExpanded(expanded); return; }
        let open = curY < H / 2;
        if (vy < -0.5) open = true; else if (vy > 0.5) open = false;        // a flick decides
        setExpanded(open);
      };
      addEventListener("pointermove", track, true); addEventListener("pointerup", done, true); addEventListener("pointercancel", done, true);
    });
  }
  dragSheet(pill, { tapToggles: true, canDock: true });

  // The edge handle: tap, or pull it left, to bring the pill back.
  edge.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const pid = e.pointerId, x0 = e.clientX; let dx = 0;
    const track = (ev) => { if (ev.pointerId === pid) dx = ev.clientX - x0; };
    const done = (ev) => {
      if (ev.pointerId !== pid) return;
      removeEventListener("pointermove", track, true); removeEventListener("pointerup", done, true); removeEventListener("pointercancel", done, true);
      if (ev.type !== "pointercancel") setDocked(false);       // a tap, or a pull to the left
    };
    addEventListener("pointermove", track, true); addEventListener("pointerup", done, true); addEventListener("pointercancel", done, true);
  });
  pill.addEventListener("click", (e) => e.preventDefault());   // the pointer handler above does the tap
  dragSheet(head, { tapToggles: false });
  // Close only when the press itself started on the scrim. A tap on the pill opens the sheet under the finger, and the click
  // that follows would otherwise land on the scrim and close it again.
  let scrimDown = false;
  scrim.addEventListener("pointerdown", () => { scrimDown = true; });
  scrim.addEventListener("click", () => { if (scrimDown) setExpanded(false); scrimDown = false; });
  close.addEventListener("click", () => setExpanded(false));
  addEventListener("keydown", (e) => { if (e.key === "Escape" && expanded) setExpanded(false); });
  addEventListener("resize", () => { if (!expanded) place(sheetH() + 40, false); });

  queue.subscribe(sync);
  sync();
  setExpanded(false, false);
  return { open: () => setExpanded(true), close: () => setExpanded(false), isOpen: () => expanded, pill, sheet };
}
