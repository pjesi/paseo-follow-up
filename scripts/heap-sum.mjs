// heap-sum.mjs <a.heapsnapshot> [b.heapsnapshot]: self size by node type and by constructor/kind; with two, the biggest differences (b - a).
// Names of objects are constructor names only; strings are counted by type and length class, never printed (real data).
import { readFileSync } from "node:fs";
const load = f => { const s = JSON.parse(readFileSync(f, "utf8")), m = s.snapshot.meta, F = m.node_fields, w = F.length, T = m.node_types[0], n = s.nodes, [t, nm, sz] = ["type", "name", "self_size"].map(x => F.indexOf(x));
  const type = {}, kind = {}; let all = 0;
  for (let i = 0; i < n.length; i += w) { const ty = T[n[i + t]], b = n[i + sz]; all += b; (type[ty] ??= [0, 0])[0] += b; type[ty][1]++;
    const k = ty === "object" ? (/^[A-Z][A-Za-z]{0,40}$/.test(s.strings[n[i + nm]]) ? `object ${s.strings[n[i + nm]]}` : "object other") : ty === "string" ? `string ${b < 1e2 ? "<100 B" : b < 1e3 ? "<1 kB" : b < 1e4 ? "<10 kB" : b < 1e5 ? "<100 kB" : ">=100 kB"}` : ty;
    (kind[k] ??= [0, 0])[0] += b; kind[k][1]++; }
  return { all, type, kind }; };
const mb = x => (x / 1048576).toFixed(1).padStart(7), [a, b] = process.argv.slice(2).map(load);
if (!b) { console.log("total", mb(a.all)); for (const [k, [s, c]] of Object.entries(a.kind).sort((x, y) => y[1][0] - x[1][0]).slice(0, 18)) console.log(mb(s), String(c).padStart(9), k); }
else { console.log("total", mb(a.all), mb(b.all), "diff", mb(b.all - a.all)); const ks = [...new Set([...Object.keys(a.kind), ...Object.keys(b.kind)])].map(k => [k, (b.kind[k]?.[0] ?? 0) - (a.kind[k]?.[0] ?? 0), (b.kind[k]?.[1] ?? 0) - (a.kind[k]?.[1] ?? 0)]).sort((x, y) => Math.abs(y[1]) - Math.abs(x[1])).slice(0, 18); for (const [k, s, c] of ks) console.log(mb(s), String(c).padStart(9), k); }
