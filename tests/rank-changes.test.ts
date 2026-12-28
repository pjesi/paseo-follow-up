import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { AiJobs, type RunInput } from "../server/ai-jobs";
import { hasNews, newParts, RANK_ANYWAY_MS, rankSeen } from "../server/rank-changes";
import { Ranker, RANKER_ROLE_DEFAULT } from "../server/ranker";
import { PriorityStore } from "../server/priorities";
import { rankWorkstream, type RankInputs } from "../shared/ranker";
import type { WorkstreamRow } from "../shared/overseer";
import { rm, tempDir } from "./support/store-temp-dir";

const HOUR = 3_600_000, NOW = Date.parse("2026-11-10T09:00:00Z");
const pr = (n: number, state: string, checks = "passed") => ({ key: `acme/app#${n}`, number: n, state, checks, threads: 0, url: null }) as WorkstreamRow["prs"][number];
const ws = (id: string, over: Partial<WorkstreamRow> = {}): WorkstreamRow => ({ workspaceId: id, title: `Fern ${id}`, branch: `tom/${id}`, group: "running", ask: null, prs: [pr(1, "OPEN"), pr(2, "OPEN")], keys: ["ACME-2468"], dormant: false, ...over }) as WorkstreamRow;
const inputs = (rows: WorkstreamRow[], over: Partial<RankInputs> = {}): RankInputs => ({ workstreams: rows.map(rankWorkstream), linear: [], slack: [], github: [], planning: null, ...over });
const between = (a: RankInputs, b: RankInputs) => newParts(rankSeen(a, "r"), rankSeen(b, "r"));

test("a-ranking-waits-for-news: agents, running checks and merged PRs are named but are no news", () => {
  const was = inputs([ws("moss")]);
  for (const [name, row, parts] of [
    ["an agent stopped", { group: "waiting" }, ["agents"]], ["checks run again", { prs: [pr(1, "OPEN", "pending"), pr(2, "OPEN", "not_started")] }, ["running checks"]],
    ["a PR merged", { prs: [pr(1, "OPEN"), pr(2, "MERGED")] }, ["merged PRs"]], ["nothing", {}, []],
  ] as [string, Partial<WorkstreamRow>, string[]][]) { const got = between(was, inputs([ws("moss", row)])); assert.deepEqual(got, parts, name); assert.equal(hasNews(got), false, name); }
  assert.deepEqual(between(inputs([ws("moss"), ws("old")]), inputs([ws("moss"), ws("old", { dormant: true, group: "quiet" })])), [], "a workspace that went to rest takes nothing from the others");
});

test("a-ranking-waits-for-news: everything else is news", () => {
  const was = inputs([ws("moss")]), one = (row: Partial<WorkstreamRow>) => inputs([ws("moss", row)]);
  const issue = { key: "ACME-7", title: "Pots", priority: "Urgent", status: "Todo", due: null, project: null, milestone: null, url: null } as RankInputs["linear"][number];
  for (const [part, now] of [
    ["asks", one({ ask: "Which pot?" })], ["needs you", one({ group: "needs" })], ["titles", one({ title: "Moss" })], ["branches", one({ branch: null })], ["keys", one({ keys: [] })],
    ["workspaces", inputs([ws("moss"), ws("new")])], ["PRs", one({ prs: [pr(1, "OPEN"), pr(2, "OPEN"), pr(3, "OPEN")] })], ["PRs", one({ prs: [pr(1, "OPEN"), pr(2, "CLOSED")] })], ["checks", one({ prs: [pr(1, "OPEN", "failed"), pr(2, "OPEN")] })],
    ["linear", inputs([ws("moss")], { linear: [issue] })], ["reviews", inputs([ws("moss")], { github: [{ repo: "acme/app", number: 45, title: "Parcel", url: null, author: null }] })],
    ["chat", inputs([ws("moss")], { slack: [{ where: "DM", who: "Omar", text: "hi", at: null }] })], ["mail", inputs([ws("moss")], { mail: [{ where: "mail", who: "Omar", text: "hi", at: null }] })],
    ["calendar", inputs([ws("moss")], { calendar: [{ title: "Sync", start: "10:00", url: null }] })], ["plan", inputs([ws("moss")], { planning: { title: null, url: null, items: [{ level: "item", title: "Moss", keys: [] }] } })],
    ["other sources", inputs([ws("moss")], { asks: [{ source: "acme-db", items: [] }] })],
    ["notes", inputs([ws("moss")], { compass: [{ source: "Plans", role: "priorities", strength: "high", until: null, what: "Moss first", workspace: "moss", by: "Dana", quote: "moss" }] as RankInputs["compass"] })],
  ] as [string, RankInputs][]) { const got = between(was, now); assert.ok(got.includes(part), `${part}: ${got}`); assert.ok(hasNews(got), part); }
  const asked = one({ ask: "Which pot?" });
  assert.ok(hasNews(between(asked, was)), "an answered ask too"); assert.ok(hasNews(newParts({}, rankSeen(was, "r"))), "a part never recorded");
  assert.deepEqual(newParts(rankSeen(was, "r"), rankSeen(was, "other")), ["rules"], "another model or other rules");
});

async function fixture(t: any) {
  const dir = await tempDir(t, "rank-changes-"); const calls: RunInput[] = []; let now = NOW, rows = [ws("moss")];
  const jobs = new AiJobs({ now: () => now, runner: async input => { calls.push(input); return { text: JSON.stringify({ priorities: [{ workspace: "moss", score: 40, reason: "Dana asked twice", sources: [] }] }), costUsd: 0, inputTokens: 10, outputTokens: 1 }; } });
  const ranker = new Ranker({ directory: dir, jobs, priorities: new PriorityStore(dir), workstreams: async () => rows, role: async () => RANKER_ROLE_DEFAULT, enabled: async () => true, now: () => now, log: () => {},
    sources: { linear: async () => [], slack: async () => [], github: async () => [], planning: async () => null } as unknown as ConstructorParameters<typeof Ranker>[0]["sources"], planningUrl: async () => null });
  let n = 0;
  return { dir, calls, ranker, at: (h: number, over: Partial<WorkstreamRow>) => { now = NOW + h * HOUR; rows = [ws("moss", over)]; }, stop: () => ({ group: (["waiting", "updates", "quiet", "running"] as const)[n++ % 4] }) };
}

test("a-ranking-waits-for-news: scheduled turns skip without news, for three hours at most, and add up from the last ranking", async t => {
  const f = await fixture(t), turn = () => f.ranker.run({ trigger: "schedule" });
  assert.equal((await turn()).skipped, null, "the first ranking");
  for (const h of [1, 2]) { f.at(h, f.stop()); const r = await turn(); assert.equal(r.skipped, "same", `${h} h`); assert.equal(r.priorities.length, 1, "the ranking stays"); }
  f.at(RANK_ANYWAY_MS / HOUR, f.stop()); assert.equal((await turn()).skipped, null, "three hours: it ranks anyway"); assert.equal(f.calls.length, 2);
  f.at(4, { prs: [pr(1, "OPEN"), pr(2, "MERGED")] }); assert.equal((await turn()).skipped, "same");
  f.at(5, { ask: "Which pot?" }); assert.equal((await turn()).skipped, null, "a new ask"); assert.equal(f.calls.length, 3);
  const { changed } = await f.ranker.state();
  assert.deepEqual(changed.map(c => [c.skipped, c.parts]), [[true, ["agents"]], [true, ["agents"]], [false, ["agents"]], [true, ["agents", "merged PRs"]], [false, ["asks", "agents"]]]);
  assert.ok(!(await readFile(join(f.dir, "ranker.json"), "utf8")).includes("Which pot"), "names and hashes, no text");
});

test("a-ranking-waits-for-news: Re-rank now and the Assistant are never put off", async t => {
  const f = await fixture(t); await f.ranker.run({ trigger: "schedule" });
  for (const trigger of ["manual", "overseer"] as const) { f.at(1, f.stop()); assert.equal((await f.ranker.run({ trigger })).skipped, null, trigger); }
  assert.equal(f.calls.length, 3);
});
