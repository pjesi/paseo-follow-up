// Preloaded (node --require) by scripts/scale-check.mjs: one full collection in the plugin worker, asked for from
// outside with SIGUSR2 (idle-floor-is-forced-once, report-only). Test harness only: nothing here ships, so it works on
// any tree scale-check measures, older ones too (--plugin-from). It is the collection the worker runs on itself after a
// burst (server/memory.ts compactHeap). Other processes (the daemon, agents) are left alone.
//   <file>.ready  this process's pid, written once the handler is in place: SIGUSR2 kills a process without one.
//   <file>        { pid, at, ok, ms } or { pid, at, ok: false, error }, replaced whole after each collection.
const file = process.env.SCALE_FORCED_GC_FILE;
if (file && process.argv.some(a => /plugin-process/.test(a))) {
  const fs = require("node:fs");
  const put = (path, text) => { fs.writeFileSync(`${path}.tmp`, text); fs.renameSync(`${path}.tmp`, path); };
  process.on("SIGUSR2", () => {
    const out = { pid: process.pid, ok: false };
    try {
      const v8 = require("node:v8");
      v8.setFlagsFromString("--expose-gc");
      const gc = require("node:vm").runInNewContext("gc");
      v8.setFlagsFromString("--no-expose-gc");
      const from = performance.now();
      gc({ type: "major", execution: "sync", flavor: "last-resort" });
      out.ms = Math.round(performance.now() - from);
      out.ok = true;
    } catch (error) { out.error = String(error?.message ?? error).slice(0, 200); }
    out.at = Date.now();
    try { put(file, JSON.stringify(out)); } catch { /* no answer: scale-check says so */ }
  });
  try { put(`${file}.ready`, String(process.pid)); } catch { /* not ready: scale-check never signals it */ }
}
// MY READING (local only): in the plugin worker, at the ages in FU_READ_AT (s): full collection, 10 s later heap spaces, outside memory and the memory map; after the last one a heap snapshot when FU_SNAP is set.
if (process.env.FU_READ_AT && process.argv.some(a => /plugin-process/.test(a))) {
  const fs = require("node:fs"), v8 = require("node:v8"), out = process.env.FU_READ_OUT, ages = process.env.FU_READ_AT.split(",").map(Number);
  const gc = () => { v8.setFlagsFromString("--expose-gc"); const g = require("node:vm").runInNewContext("gc"); v8.setFlagsFromString("--no-expose-gc"); g({ type: "major", execution: "sync", flavor: "last-resort" }); };
  ages.forEach((s, i) => setTimeout(() => { try { gc(); } catch {} setTimeout(() => { try {
    const m = process.memoryUsage(), roll = Object.fromEntries(fs.readFileSync("/proc/self/smaps_rollup", "utf8").split("\n").map(l => /^(\w+):\s+(\d+) kB/.exec(l)).filter(Boolean).map(x => [x[1], x[2] / 2 ** 10]));
    fs.appendFileSync(`${out}/read-${process.pid}.jsonl`, JSON.stringify({ s, up: process.uptime(), m, roll, stat: v8.getHeapStatistics(), spaces: v8.getHeapSpaceStatistics().map(x => [x.space_name, x.space_size, x.space_used_size]), handles: process.getActiveResourcesInfo().length }) + "\n");
    try { fs.appendFileSync(`${out}/arena-${process.pid}.jsonl`, JSON.stringify({ s, arenas: require("./arena-walk.cjs")() }) + "\n"); } catch (e) { fs.appendFileSync(`${out}/err.txt`, "arena " + e + "\n"); }
    fs.writeFileSync(`${out}/smaps-${process.pid}-${s}.txt`, fs.readFileSync("/proc/self/smaps"));
    if (process.env.FU_SNAP && i === ages.length - 1) v8.writeHeapSnapshot(`${out}/${process.pid}.heapsnapshot`);
  } catch (e) { fs.appendFileSync(`${out}/err.txt`, String(e) + "\n"); } }, 1e4).unref(); }, s * 1e3).unref());
}
