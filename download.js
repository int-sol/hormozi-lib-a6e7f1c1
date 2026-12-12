// The Download sheet. createDownloader({ eng, engine }).open(listing)
//   listing: { label, sortText, fetched, mode, modes: { videos: { items: () => [...] }, clips: { items: () => [...] } }, choose }
//   item: { vi, st, en, vid (video id), head: (n, total) => text }
// Fetches the transcript shards only after the sheet opens, shows progress, then the word count, an inline timestamps
// switch and one download button per part. One plain .txt per part.
import { loadBodies, renderAll, planParts, countWords, LIMIT, PREFACE_WORDS } from "./export.js?v=mxjunfff";

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const nf = new Intl.NumberFormat("en-US");
const NOUN = { videos: ["video", "videos"], clips: ["clip", "clips"] };
const noun = (mode, n) => NOUN[mode][n === 1 ? 0 : 1];
const slug = (s) => s.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40).replace(/-$/, "");

export function downloadIcon() {
  const ns = "http://www.w3.org/2000/svg";
  const s = document.createElementNS(ns, "svg");
  s.setAttribute("viewBox", "0 0 16 16"); s.setAttribute("aria-hidden", "true");
  const p = document.createElementNS(ns, "path");
  p.setAttribute("d", "M8 2v8M4.5 7 8 10.5 11.5 7M3 13h10");
  s.append(p);
  return s;
}

export function createDownloader({ eng, engine }) {
  let adsP = null;
  const ads = () => adsP || (adsP = eng.json("d/ads.json"));
  let openSheet = null;

  async function open(listing) {
    if (openSheet) openSheet.close();
    const scrim = el("div", "dls-scrim");
    const sheet = el("section", "dls");
    sheet.setAttribute("role", "dialog"); sheet.setAttribute("aria-modal", "true"); sheet.setAttribute("aria-label", "Download");
    const head = el("div", "dls-head");
    head.append(el("h2", "dls-title", "Download"));
    const closeBtn = el("button", "dls-x", "Close"); closeBtn.type = "button";
    head.append(closeBtn);
    const what = el("p", "dls-what");
    const choose = el("div", "dls-seg");
    const prog = el("div", "dls-prog"); const bar = el("div", "dls-bar"); prog.append(bar);
    const status = el("p", "dls-status");
    const big = el("div", "dls-words");
    const sw = el("label", "dls-sw");
    const cb = el("input"); cb.type = "checkbox"; cb.setAttribute("aria-label", "Timestamps");
    sw.append(cb, el("span", "dls-knob"), el("span", "dls-swt", "Timestamps"));
    const parts = el("div", "dls-parts");
    sheet.append(head, what);
    if (listing.choose) sheet.append(choose);
    sheet.append(prog, status, big, sw, parts);
    document.body.append(scrim, sheet);
    const prevFocus = document.activeElement;
    document.documentElement.classList.add("dls-open");

    let mode = listing.mode, stamps = false, run = 0, closed = false;
    const cache = {};    // mode -> { items, bodies }
    function close() {
      if (closed) return;
      closed = true; run++;
      scrim.remove(); sheet.remove(); document.documentElement.classList.remove("dls-open");
      removeEventListener("keydown", onKey);
      openSheet = null;
      if (prevFocus && prevFocus.focus) prevFocus.focus({ preventScroll: true });
    }
    const onKey = (e) => { if (e.key === "Escape") close(); };
    addEventListener("keydown", onKey);
    scrim.addEventListener("click", close);
    closeBtn.addEventListener("click", close);
    openSheet = { close };

    if (listing.choose) {
      for (const [id, text] of [["clips", "Matching clips"], ["videos", "Whole videos"]]) {
        const b = el("button", "dls-segb" + (id === mode ? " on" : ""), text); b.type = "button"; b.dataset.mode = id;
        b.addEventListener("click", () => { if (mode === id) return; mode = id; for (const x of choose.children) x.classList.toggle("on", x.dataset.mode === mode); prepare(); });
        choose.append(b);
      }
    }
    cb.addEventListener("change", () => { stamps = cb.checked; if (cache[mode]) show(); });

    function setProgress(f, text) {
      prog.hidden = false; bar.style.width = Math.round(Math.max(0, Math.min(1, f)) * 100) + "%";
      status.textContent = text; status.hidden = false;
      big.hidden = true; sw.hidden = true; parts.hidden = true;
    }

    async function prepare() {
      const my = ++run;
      sheet.dataset.ready = "";
      const items = listing.modes[mode].items();
      const nv = new Set(items.map((i) => i.vi)).size;
      what.textContent = nf.format(items.length) + " " + noun(mode, items.length) + (mode === "clips" ? " from " + nf.format(nv) + " " + noun("videos", nv) : "");
      if (cache[mode]) { show(); return; }
      setProgress(0, "Loading transcripts");
      try {
        await engine();
        const cuts = await ads();
        if (my !== run) return;
        const bodies = await loadBodies(eng, items, cuts, {
          isCancelled: () => my !== run,
          onProgress: (a, b) => setProgress(a / b, "Loading transcripts " + Math.round((a / b) * 100) + "%"),
        });
        if (my !== run) return;
        cache[mode] = { items, bodies };
        await show();
      } catch (e) {
        if (my !== run || String(e.message) === "cancelled") return;
        console.error(e);
        prog.hidden = true; big.hidden = true; sw.hidden = true; parts.hidden = true;
        status.hidden = false; status.textContent = "Could not load the transcripts. Check the connection and try again.";
        const retry = el("button", "dls-go", "Try again"); retry.type = "button";
        retry.addEventListener("click", () => { retry.remove(); prepare(); });
        parts.hidden = false; parts.replaceChildren(retry);
      }
    }

    async function show() {
      const my = ++run;
      sheet.dataset.ready = "";
      const { items, bodies } = cache[mode];
      setProgress(0.99, "Counting words");
      const heads = items.map((it, i) => it.head(i + 1, items.length));
      const texts = await renderAll(heads, bodies, stamps, (f) => { if (my === run) setProgress(f, "Counting words"); });
      if (my !== run) return;
      const counts = texts.map(countWords);
      const total = counts.reduce((a, b) => a + b, 0);
      const plan = planParts(counts);
      prog.hidden = true; status.hidden = true;
      big.hidden = false; sw.hidden = false; parts.hidden = false;
      big.replaceChildren(el("b", null, nf.format(total)), " words" + (plan.length > 1 ? " in " + plan.length + " parts" : ""));
      parts.replaceChildren();
      const N = plan.length;
      const today = new Date().toISOString().slice(0, 10);
      const nvAll = new Set(items.map((i) => i.vi)).size;
      const fileBase = "hormozi-" + mode + (slug(listing.label) ? "-" + slug(listing.label) : "");
      plan.forEach(([a, b], k) => {
        const words = counts.slice(a, b).reduce((x, y) => x + y, 0);
        const row = el("div", "dls-part");
        const lab = el("span", "dls-pl");
        lab.append(el("b", null, N > 1 ? "Part " + (k + 1) + " of " + N : "Text file"), el("span", "dls-pm", nf.format(words) + " words" + (N > 1 ? " \u00b7 " + (b - a) + " " + noun(mode, b - a) : "")));
        const btn = el("button", "dls-go", "Download"); btn.type = "button"; btn.dataset.part = String(k + 1);
        btn.setAttribute("aria-label", "Download " + (N > 1 ? "part " + (k + 1) + " of " + N : "text file"));
        btn.addEventListener("click", () => {
          const pre = [
            "Hormozi Library export",
            "Listing: " + (mode === "clips" ? "clips" : "videos") + ", " + listing.label + ", " + listing.sortText,
            "Contents: " + nf.format(items.length) + " " + noun(mode, items.length) + (mode === "clips" ? " from " + nf.format(nvAll) + " " + noun("videos", nvAll) : "") + ", " + nf.format(total) + " words" + (N > 1 ? "; this is part " + (k + 1) + " of " + N + ", items " + (a + 1) + " to " + b : ""),
            "Views as of " + listing.fetched + ". Exported " + today + ".",
            "",
          ].join("\n");
          const text = pre + "\n" + texts.slice(a, b).join("\n");
          const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
          const url = URL.createObjectURL(blob);
          const link = el("a"); link.href = url; link.download = fileBase + (N > 1 ? "-part-" + (k + 1) + "-of-" + N : "") + ".txt";
          link.style.display = "none"; document.body.append(link); link.click();
          setTimeout(() => { link.remove(); URL.revokeObjectURL(url); }, 60000);
          btn.textContent = "Saved"; btn.classList.add("done"); setTimeout(() => { btn.textContent = "Download"; btn.classList.remove("done"); }, 2500);
        });
        row.append(lab, btn);
        parts.append(row);
      });
      sheet.dataset.words = String(total); sheet.dataset.parts = String(N);
      sheet.dataset.ready = "1";
    }

    prepare();
    closeBtn.focus({ preventScroll: true });
  }
  return { open };
}
