// Sizes only: walks glibc 2.39's non-main malloc arenas of THIS process. Used/free per size class, resident pages, top. No contents leave.
const fs = require("node:fs"), H = 64 * 1048576;
module.exports = function walk() {
  const fd = fs.openSync("/proc/self/mem", "r"), pm = fs.openSync("/proc/self/pagemap", "r"), res = [];
  const rd = (at, n) => { const b = Buffer.alloc(n); fs.readSync(fd, b, 0, n, at); return b; };
  const maps = fs.readFileSync("/proc/self/maps", "utf8").split("\n").map(l => /^([0-9a-f]+)-([0-9a-f]+) (rw-p) \S+ \S+ 0\s*$/.exec(l)).filter(Boolean).map(m => [parseInt(m[1], 16), parseInt(m[2], 16)]);
  for (const [a, e] of maps) { if (a % H) continue;
    const h = rd(a, 48), size = Number(h.readBigUInt64LE(16)); if (a + size > e || size < 4096 || size > H) continue;
    const b = rd(a, size); let best = null;
    // first chunk: heap_info (0x30) + malloc_state (~0x898) on the first heap; only heap_info on later ones
    for (let s = 0x30; s < 0xa00 && !best; s += 16) { let p = s, n = 0; const cs = [];
      while (p + 16 <= size) { const w = b.readUInt32LE(p + 8) + b.readUInt32LE(p + 12) * 2 ** 32, c = w - (w % 8) - ((w % 16) >= 8 ? 8 : 0); if (c < 32 || c % 16 || p + c > size) break; cs.push([p, c, w % 2]); p += c; n++; if (p === size) break; }
      if (p === size && n > 20) best = cs; else if (size - p <= 32 && n > 20) best = cs; }
    const pages = Math.ceil(size / 4096), pg = Buffer.alloc(pages * 8); fs.readSync(pm, pg, 0, pages * 8, a / 4096 * 8);
    let resident = 0; const isRes = []; for (let i = 0; i < pages; i++) { const r = (pg[i * 8 + 7] & 0x80) !== 0; isRes.push(r); if (r) resident++; }
    const o = { size, resident: resident * 4096, chunks: best?.length ?? 0, ok: !!best, used: {}, free: {}, freeRes: 0, top: 0 };
    if (best) best.forEach(([p, c], i) => { const last = i === best.length - 1; if (last) { o.top = c; return; }
      const used = best[i + 1][2] === 1, k = 2 ** Math.ceil(Math.log2(c)), t = used ? o.used : o.free; (t[k] ??= [0, 0]); t[k][0]++; t[k][1] += c;
      if (!used) for (let q = Math.ceil(p / 4096); q < Math.floor((p + c) / 4096); q++) if (isRes[q]) o.freeRes += 4096; });
    res.push(o); }
  fs.closeSync(fd); fs.closeSync(pm); return res; };
