// Shared tokenizer. Used by the build and by the browser, so word positions always agree.
const WORD = /[\p{L}\p{N}]+(?:['\u2019][\p{L}\p{N}]+)*/gu;
const ASCII = /^[\x00-\x7f]*$/;

export function norm(s) {
  if (!ASCII.test(s)) s = s.normalize("NFKD").replace(/\p{M}/gu, "");
  return s.toLowerCase().replace(/['\u2019]/g, "");
}

// Returns [{t, s, e}]: token, and its start/end character in the original text.
export function tokens(text) {
  const out = [];
  for (const m of text.matchAll(WORD)) {
    const n = norm(m[0]);
    if (/^[a-z0-9]+$/.test(n)) { out.push({ t: n, s: m.index, e: m.index + m[0].length }); continue; }
    for (const p of n.split(/[^a-z0-9]+/)) if (p) out.push({ t: p, s: m.index, e: m.index + m[0].length });
  }
  return out;
}

// FNV-1a, 32 bit. Picks the shard file a term lives in.
export function termShard(term, nShards) {
  let h = 0x811c9dc5;
  for (let i = 0; i < term.length; i++) { h ^= term.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h % nShards;
}
