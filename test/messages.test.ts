import "./tidy.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { ADMIN, lab, sleep, yes } from "./lab.ts";
import { Slack, slackOf, slackText } from "../src/messages/slack.ts";

const db = { skip: ADMIN ? false : "set DATABASE_URL to run this", timeout: 180_000 };
/** Slack as far as we use it: two methods, a token, pages of history, and metadata only for those who ask. */
async function pretendSlack() {
  const s = { url: "", posts: [] as { ts: string; text: string; metadata: any }[], /** Set to refuse everything with this error. */ down: "", /** Saves the message, then cuts the line. */ cut: 0, page: 2, close: async () => {} };
  const server = createServer(async (q, r) => {
    let text = ""; for await (const c of q) text += c;
    const f = new URLSearchParams(text), say = (x: object) => r.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(x));
    if (q.headers.authorization !== "Bearer xoxb-pretend") return say({ ok: false, error: "invalid_auth" });
    if (s.down) return say({ ok: false, error: s.down });
    if (f.get("channel") !== "C0123456") return say({ ok: false, error: "channel_not_found" });
    if (q.url === "/chat.postMessage") {
      const ts = `${(Date.now() / 1000).toFixed(3)}${String(s.posts.length).padStart(3, "0")}`; s.posts.push({ ts, text: f.get("text")!, metadata: JSON.parse(f.get("metadata")!) });
      if (s.cut > 0) { s.cut--; return void q.socket.destroy(); }
      return say({ ok: true, ts });
    }
    if (q.url === "/conversations.history") {
      const all = s.posts.filter((p) => Number(p.ts) >= Number(f.get("oldest") ?? 0)).reverse(), from = Number(f.get("cursor") ?? 0), next = from + s.page;
      return say({ ok: true, messages: all.slice(from, next).map(({ metadata, ...p }) => ({ ...p, ...(f.get("include_all_metadata") === "true" ? { metadata } : {}) })), has_more: next < all.length, response_metadata: { next_cursor: next < all.length ? String(next) : "" } });
    }
    say({ ok: false, error: "unknown_method" });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  s.url = `http://127.0.0.1:${(server.address() as { port: number }).port}`; s.close = async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)); };
  return s;
}
type S = Awaited<ReturnType<typeof pretendSlack>>; type L = Awaited<ReturnType<typeof lab>>;
const it = (name: string, setup: Parameters<typeof lab>[0], fn: (l: L, s: S) => Promise<void>) => test(name, db, async () => { const s = await pretendSlack(); try { const l = await lab({ worker: "messages-worker.ts", slack: s.url, ...setup } as any); try { await fn(l, s); } finally { await l.close(); } } finally { await s.close(); } });
const until = async (what: string, ok: () => unknown) => { for (let n = 0; n < 1500; n++) { if (await ok()) return; await sleep(20); } throw new Error(`never: ${what}`); };
const heads = (s: S) => s.posts.map((p) => p.text.split(":")[0]);
const keys = (s: S) => s.posts.map((p) => p.metadata.event_payload.key);

it("a waiting plan and a finished run are told once, with a link", {}, async (l, s) => {
  await l.start("fix", "notes", "", (d) => { d.features[""] = { title: "Save *notes* <!channel> & more" }; }); l.boot();
  await l.drive(() => null, { until: (x) => x.state === "waiting" });
  await until("a question", () => s.posts.length === 1);
  assert.equal(s.posts[0]!.text.split("\n")[0], "Waits for you: *Save ∗notes∗ &lt;!channel&gt; &amp; more*");
  assert.match(s.posts[0]!.text, /ready for your approval\.\n<https:\/\/factory\.example\.com\/runs\/run\|Read it and answer>$/);
  await l.drive(async_yes(s)); await until("the end", () => heads(s).at(-1) === "Finished");
  assert.match(s.posts.at(-1)!.text, /It cost \$\d+\.\d\d\./);
  await sleep(300); assert.equal(new Set(keys(s)).size, s.posts.length);
  assert.ok((await l.store.messages()).every((m) => m.sent_at && !m.error));
});
/** Answers a question only after its message arrived, as a person would. */
const async_yes = (s: S) => (w: { topic: string }) => (keys(s).includes(`run/${w.topic}:waiting`) ? yes() : null);

it("killed at every risky point, no message is lost or sent twice", { crashes: true }, async (l, s) => {
  await l.start("fix", "notes"); l.boot();
  await l.drive(async_yes(s)); await until("the end", () => heads(s).includes("Finished"));
  await until("everything written down", async () => (await l.store.messages()).every((m) => m.sent_at));
  const read = () => readFileSync(path.join(l.dir, "crashes.txt"), "utf8").trim().split("\n");
  // The last kill comes a moment after its message is written down.
  await until("the last kill", () => read().length >= s.posts.length * 3); const points = read();
  for (const kind of ["message begun", "message sent", "message recorded"]) assert.ok(points.some((p) => p.startsWith(kind)), kind);
  assert.equal(new Set(keys(s)).size, s.posts.length, "none twice"); assert.equal(points.length, s.posts.length * 3);
});
it("Slack being away never holds up a run, and nothing is lost", {}, async (l, s) => {
  s.down = "service_unavailable"; await l.start("fix", "notes"); l.boot();
  assert.equal((await l.drive(yes)).state, "finished"); assert.equal(s.posts.length, 0);
  await until("the reason", async () => (await l.store.messages()).some((m) => /service_unavailable/.test(m.error ?? "")));
  s.down = ""; await until("the end", () => s.posts.length > 0); await sleep(300);
  assert.deepEqual(heads(s), ["Finished"], "questions that are answered already are not sent any more");
});
it("a message whose answer got lost is found and not sent again", {}, async (l, s) => {
  s.cut = 1; await l.start("fix", "notes"); l.boot();
  await l.drive(() => null, { until: (x) => x.state === "waiting" });
  await until("it is written down", async () => (await l.store.messages()).some((m) => m.sent_at));
  await sleep(300); assert.equal(s.posts.length, 1);
});
it("a failed run is told, a run that a person stopped is not", {}, async (l, s) => {
  await l.start("fix", "notes", "", (d) => { d.pipelines.fix = ["no-such-stage"]; }, "broken"); await l.start("fix", "notes", "", () => {}, "ended"); l.boot();
  await l.drive(() => null, { run: "broken" }); assert.equal((await l.drive(() => ({ decision: "stop" }), { run: "ended" })).state, "stopped");
  await until("the failure", () => heads(s).includes("Failed")); await sleep(300);
  assert.ok(!keys(s).includes("ended/run:ended")); assert.doesNotMatch(s.posts.find((p) => p.text.startsWith("Failed"))!.text, /undefined/);
});
it("what a check or an agent wrote never leaves the factory", { script: { always: ["build/app"] } }, async (l, s) => {
  await l.start("fix", "notes"); l.boot();
  const st = await l.drive((w) => (w.why === "approval" ? yes() : null), { until: (x) => x.waiting.some((w) => w.why === "blocked") });
  assert.match(st.waiting[0]!.reason, /2 tests failed/); await until("the question", () => s.posts.some((p) => /without your answer/.test(p.text)));
  assert.ok(s.posts.every((p) => !/tests failed/.test(p.text)));
});

test("a message is found among many, and a setup that does not work says why", async () => {
  const s = await pretendSlack(), ok = new Slack("xoxb-pretend", "C0123456", s.url), m = { head: "Test", title: "x", text: "y", link: null, pull: null };
  try {
    const since = new Date(); for (let n = 0; n < 7; n++) await ok.send(`k${n}`, m);
    assert.equal(await ok.lookup("k0", since), s.posts[0]!.ts); assert.equal(await ok.lookup("other", since), null); await ok.check(); await ok.test(null);
    await assert.rejects(new Slack("xoxb-wrong", "C0123456", s.url).check(), /SLACK_BOT_TOKEN is not accepted/);
    await assert.rejects(new Slack("xoxb-pretend", "C9999999", s.url).check(), /SLACK_CHANNEL, or the app was not added/);
  } finally { await s.close(); }
  await assert.rejects(ok.check(), /Slack does not answer/);
  assert.equal(slackOf({}), null); assert.throws(() => slackOf({ SLACK_BOT_TOKEN: "xoxb-1" }), /SLACK_CHANNEL has no value/); assert.throws(() => slackOf({ SLACK_BOT_TOKEN: "xoxp-1", SLACK_CHANNEL: "C0123456" }), /starts with xoxb-/); assert.throws(() => slackOf({ SLACK_BOT_TOKEN: "xoxb-1", SLACK_CHANNEL: "#factory" }), /ID of a channel/);
  assert.equal(slackText({ ...m, head: "Finished", link: "https://f.example/runs/r", pull: "https://github.com/a/b/pull/1" }), "Finished: *x*\ny\n<https://f.example/runs/r|Open the run>  ·  <https://github.com/a/b/pull/1|Pull request>");
});
