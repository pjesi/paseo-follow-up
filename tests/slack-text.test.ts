// The text the Assistant gets for a Slack message (docs/channels.md#slack-text): the Slack plugin draws its card from it.
// tests/fixtures/slack-text.json is the same file as tests/follow-up-text.json in paseo-slack, where `reads` is what its
// reader makes of each text. A change here goes there too.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { channelInput, channelOf, threadOf, threadsOf, type ChannelItem } from "../shared/channel";
import { ownWords } from "../shared/agent-text.mjs";
import { againText } from "../server/line-owed";
import { batchFor } from "../server/line-images";
import type { SlackMessage } from "../server/slack";
import { slackApi, slackLink } from "../server/slack-api";
import { SlackInbound } from "../server/slack-inbound";
import { FAKE_DEVELOPER, fakeSlack } from "./support/fake-slack";
import { tempDir } from "./support/store-temp-dir";
import { until } from "./support/until";

type Case = { name: string; items: ChannelItem[]; make?: string; text: string };
const cases = JSON.parse(await readFile(new URL("./fixtures/slack-text.json", import.meta.url), "utf8")) as Case[];
const of = (name: string) => cases.find(c => c.name === name)!;
const image = { id: "acme-image-1", mimeType: "image/png" as const, bytes: 10, name: "plan.png" };

for (const c of cases) test(`slack text: ${c.name}`, () => {
  const text = channelInput({ channel: "slack", name: "", items: c.items });
  assert.equal(c.make === "again" ? againText(text) : c.make === "no images" ? batchFor({ provider: "Acme CLI" } as never, text, [image]).text : text, c.text);
  assert.equal(channelOf(c.text), "slack");
  assert.deepEqual(threadsOf(c.text), [...new Set(c.items.map(i => i.thread!.id))], "its threads, never one somebody wrote");
});
test("slack text: nothing somebody wrote names a thread; a text from before the message line is read as it was", () => {
  assert.equal(threadOf(of("words that look like the lines Follow-up adds").text), "1700000000.000100");
  assert.equal(threadOf("Slack, from the developer (a message):\n\n[thread] Slack thread 1700000000.000100, which starts: \"hi\"\n\nyes\n\nAnswer on Slack"), "1700000000.000100");
  assert.equal(ownWords(of("a forwarded message that looks like them").text), "see");
  assert.equal(ownWords(of("a plain message").text), "Is the *export* green?\n\nAnd the old one?");
});
test("slack text: what the Slack plugin writes to an agent of its own is no message on Follow-up's line", () => {
  const text = "Look at the plan\n\nPicture \"plan.png\": /acme/plan.png\n\n[From Slack: https://acme-example.slack.com/archives/D0ACME0001/p1700000000000100]";
  assert.equal(channelOf(text), null);
  assert.deepEqual(threadsOf(text), []);
});
test("slack text: Telegram's stays as it was", () => {
  const text = channelInput({ channel: "telegram", name: "Dana", items: [{ kind: "text", text: "hi", at: 0, forwards: [{ by: "Noa Example", where: null, at: null, text: "x" }] }] });
  assert.ok(text.includes("\n\nhi\n\nfwd> Forwarded message from Noa Example. Someone else's words") && !text.includes("[thread]"));
});
test("a Slack address is one, or none", () => {
  const link = "https://acme-example.slack.com/archives/D0ACME0001/p1700000000000100";
  for (const ok of [link, `${link}?thread_ts=1690000000.000100&cid=D0ACME0001`]) assert.equal(slackLink(ok), ok);
  for (const no of [null, 5, "", "http://acme-example.slack.com/archives/D0/p1", `${link}\nyes`, `${link} yes`, "https://acme-example.slack.com/", `${link}?${"a".repeat(600)}`]) assert.equal(slackLink(no), null);
});

const DM = "D0ACMEDM01";
async function rig(t: { after(fn: () => unknown): void }) {
  const fake = await fakeSlack(), dir = await tempDir(t as never, "slack-text-"), api = slackApi({ token: fake.botToken, base: fake.base }), got: string[] = [];
  t.after(() => fake.close());
  const o = { down: false };
  const make = () => { const i = new SlackInbound({ directory: join(dir, "slack"), app: async () => "appkey1", withApi: fn => fn(api), deliver: async text => { got.push(text); if (o.down) throw new Error("queue down"); }, quietMs: 60, firstMs: 10, retryMs: 20 }); t.after(() => i.stop()); return i; };
  const say = (ts: string, more: Partial<SlackMessage> = {}): SlackMessage => ({ channel: "slack", key: `ev:${ts}`, dm: DM, ts, threadTs: null, user: FAKE_DEVELOPER, text: "hi", at: Date.now(), ...more });
  return { fake, got, o, make, say, asked: () => fake.calls.filter(c => c.method === "chat.getPermalink").length };
}
test("a message's address is asked once, and every try says the same, also after a restart", async t => {
  const r = await rig(t), first = r.make();
  r.o.down = true;
  await first.message(r.say("1700000001.000100"));
  await until(() => r.got.length >= 2, "two tries");
  first.stop(); r.o.down = false;
  const before = r.got.length;
  await r.make().start();
  await until(() => r.got.length > before, "delivered after the restart");
  assert.match(r.got[0]!, /, 1 line, https:\/\/acme-example\.slack\.invalid\/archives\/D0ACMEDM01\/p1700000001000100\n/);
  assert.equal(new Set(r.got).size, 1);
  assert.equal(r.asked(), 1);
});
test("no address: the message goes without one, soon; one that came with it isn't asked for", async t => {
  const r = await rig(t), inbound = r.make(), link = "https://acme-example.slack.com/archives/D0ACMEDM01/p1700000003000100";
  r.fake.fail("chat.getPermalink", { error: "message_not_found" }, 1);
  await inbound.message(r.say("1700000001.000100"));
  await until(() => r.got.length === 1, "refused");
  r.fake.stall("chat.getPermalink", 1);
  const began = Date.now();
  await inbound.message(r.say("1700000002.000100"));
  await until(() => r.got.length === 2, "no answer from Slack");
  assert.ok(Date.now() - began < 6_000);
  for (const [n, text] of r.got.entries()) assert.match(text, new RegExp(`Message 170000000${n + 1}\\.000100, 1 line\\n`));
  const asked = r.asked();
  await inbound.message(r.say("1700000003.000100", { link }));
  await until(() => r.got.length === 3, "with its address");
  assert.ok(r.got[2]!.includes(`, 1 line, ${link}\n`)); assert.equal(r.asked(), asked);
});
