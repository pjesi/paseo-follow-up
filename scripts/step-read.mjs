// step-read.mjs <out dir> <tree>: prints the worker's readings (the biggest plugin process) and its memory map by kind.
import { readFileSync, readdirSync } from "node:fs";
const [dir, tree] = process.argv.slice(2), M = 1048576;
const runs = readdirSync(dir).filter(f => /^read-/.test(f)).map(f => ({ pid: /\d+/.exec(f)[0], rows: readFileSync(`${dir}/${f}`, "utf8").trim().split("\n").map(l => JSON.parse(l)) })).sort((a, b) => Math.max(...b.rows.map(r => r.m.rss)) - Math.max(...a.rows.map(r => r.m.rss)));
const w = runs[0]; if (!w) { console.log(`STEP-NONE ${tree}`); process.exit(0); }
for (const r of w.rows) {
  const kinds = {}; let k = null, size = 0;
  for (const l of readFileSync(`${dir}/smaps-${w.pid}-${r.s}.txt`, "utf8").split("\n")) {
    const h = /^([0-9a-f]+)-([0-9a-f]+) (\S+) \S+ \S+ \d+\s*(.*)$/.exec(l);
    if (h) { size = (parseInt(h[2], 16) - parseInt(h[1], 16)) / M; k = h[4] === "[heap]" ? "malloc heap" : h[4] && !h[4].startsWith("[anon") ? "file" : size <= 0.26 ? "anon 256K" : size <= 1.1 ? "anon <=1M" : size <= 16 ? "anon <=16M" : "anon >16M"; continue; }
    const m = /^Rss:\s+(\d+)/.exec(l); if (m && k) { (kinds[k] ??= [0, 0])[0] += m[1] / 2 ** 10; kinds[k][1]++; }
  }
  console.log(`STEP-READ ${JSON.stringify({ tree, s: r.s, m: Object.fromEntries(Object.entries(r.m).map(([a, b]) => [a, +(b / M).toFixed(2)])), anon: +r.roll.Anonymous.toFixed(1), physical: +(r.stat.total_physical_size / M).toFixed(1), malloced: +(r.stat.malloced_memory / M).toFixed(2), handles: r.handles, spaces: r.spaces.map(([a, b, c]) => [a, +(b / M).toFixed(1), +(c / M).toFixed(1)]), kinds: Object.fromEntries(Object.entries(kinds).map(([a, [b, c]]) => [a, [+b.toFixed(1), c]])) })}`);
}
try { for (const l of readFileSync(`${dir}/arena-${w.pid}.jsonl`, "utf8").trim().split("\n")) console.log(`STEP-ARENA ${JSON.stringify({ tree, ...JSON.parse(l) })}`); } catch (e) { console.log(`STEP-NOARENA ${tree} ${e.message}`); }
console.log(`STEP-PID ${w.pid}`);
