import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { request as raw } from "node:http";
import path from "node:path";
import { ADMIN, lab } from "./lab.ts";
import { hashOf } from "../src/engine/hash.ts";
import { Home } from "../src/runner/home.ts";
import { between, readPatch } from "../src/web/diff.ts";
import { html } from "../src/web/html.ts";
import { proofOf } from "../src/web/evidence.ts";
import { web } from "../src/web/server.ts";
import type { Proof, Run } from "../ui/src/types.ts";

const db = { skip: ADMIN ? false : "set DATABASE_URL to run this", timeout: 120_000 }, KEY = "a-long-secret-key";
const patch = (line: string) => `diff --git a/src/a.js b/src/a.js\nindex 1..2 100644\n--- a/src/a.js\n+++ b/src/a.js\n@@ -1,2 +1,3 @@ start\n one\n-two\n+${line}\n+three\n`;

async function site(l: Awaited<ReturnType<typeof lab>>) {
  const home = new Home(path.join(l.dir, "home")), server = web({ store: l.store, home, key: KEY, hosts: ["localhost", "127.0.0.1"], by: "enrike" });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port, base = `http://127.0.0.1:${port}`;
  let cookie = "";
  const go = (at: string, o: { method?: string; form?: Record<string, string>; origin?: string | null; cookie?: string; host?: string; https?: boolean } = {}) => new Promise<{ status: number; text: string; headers: any }>((ok, no) => {
    const body = o.form ? new URLSearchParams(o.form).toString() : "", q = raw(`${base}${at}`, { method: o.method ?? (o.form ? "POST" : "GET"), headers: { host: o.host ?? `127.0.0.1:${port}`, cookie: o.cookie ?? cookie, ...(o.https ? { "x-forwarded-proto": "https" } : {}), ...(o.form ? { "content-type": "application/x-www-form-urlencoded", ...(o.origin === null ? {} : { origin: o.origin ?? base }) } : {}) } }, async (r) => { let text = ""; for await (const c of r) text += c; ok({ status: r.statusCode!, text, headers: r.headers }); });
    q.on("error", no); q.end(body);
  });
  const enter = async () => { const r = await go(`/?key=${KEY}`); assert.equal(r.status, 303); assert.equal(r.headers.location, "/"); assert.match(r.headers["set-cookie"][0], /HttpOnly; SameSite=Strict/); assert.doesNotMatch(r.headers["set-cookie"][0], /Secure/); assert.match((await go(`/?key=${KEY}`, { https: true })).headers["set-cookie"][0], /^__Host-factory_[0-9a-f]{8}=.*; Path=\/; .*; Secure$/); cookie = r.headers["set-cookie"][0].split(";")[0]; };
  return { home, go, enter, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}
test("without the key, under another name, or from another page, nothing is shown or saved", db, async () => {
  const l = await lab({}), s = await site(l);
  try {
    await l.start("fix", "notes"); l.boot(); const w = (await l.drive(() => null, { until: (x) => x.state === "waiting" })).waiting[0]!, form = { topic: w.topic, artifact: w.artifact, decision: "approve" };
    for (const at of ["/", "/new", "/runs/run", "/changes", "/data", "/data/runs/run", "/data/runs/run/calls", "/data/costs/2026-12", "/data/costs/2026-12/other", "/costs", "/app/"]) { const r = await s.go(at); assert.equal(r.status, 401, at); assert.doesNotMatch(r.text, /notes|Waits/i); }
    assert.equal((await s.go("/?key=wrong")).status, 403); assert.equal((await s.go("/runs/run/decide", { form })).status, 401);
    await s.enter();
    assert.equal((await s.go("/", { host: "evil.example" })).status, 421); assert.equal((await s.go(`/?key=${KEY}`, { host: "evil.example" })).status, 421);
    for (const origin of ["https://evil.example", "null", null]) assert.equal((await s.go("/runs/run/decide", { form, origin })).status, 403, String(origin));
    assert.equal((await s.go("/runs/run/decide", { method: "GET" })).status, 404);
    assert.equal((await l.store.decisionIds("run")).length, 0); assert.equal(l.world().length, 0);
    for (const at of ["/data/runs/run", "/data/nothing"]) { const p = await s.go(at); assert.match(p.headers["content-security-policy"], /default-src 'none'.*script-src 'self';.*frame-ancestors 'none'/); assert.doesNotMatch(p.text, /<script|onclick=/); }
    const no = await s.go("/"); assert.equal(no.status, 503); assert.match(no.text, /npm run page/, "without the built page it says what to do");
  } finally { await s.close(); await l.close(); }
});
test("what is shown is what is approved, also for hostile text and changed files", db, async () => {
  const l = await lab({}), s = await site(l);
  try {
    await l.start("fix", "notes", "", (d) => { d.stages.check!.effects = ["merge"]; });
    const say = (key: string, type: string, data: object) => l.store.append("run", key, type, data), built = (n: number, version: string, line: string) => say(`build@1#${n}/app/1:agent`, "agent.finished", { stage: "build", component: "app", cost_usd: 0.1, evidence: n === 1 ? [file] : [], artifact: { type: "change", hash: `h${n}`, body: { version, patch: patch(line), title: "<img src=x onerror=alert(1)>", summary: "</div><script>alert(1)</script>" } } });
    const text = '{"type":"assistant","message":{"content":[{"type":"text","text":"<script>alert(2)</script>"}]}}\n', file = { name: "conversation.jsonl", path: "evidence/run/c.jsonl", sha256: createHash("sha256").update(text).digest("hex") };
    mkdirSync(s.home.at("evidence/run"), { recursive: true }); writeFileSync(s.home.at(file.path), text);
    await say("run:started", "run.started", {}); await say("plan#1/1:agent", "agent.finished", { stage: "plan", component: null, cost_usd: 0.1, evidence: [], artifact: { type: "plan", hash: "p", body: { phases: [{ name: "All", changes: [{ component: "app", task: "Do it" }] }] } } });
    await built(1, "v1", "deux"); await built(2, "v2", "zwei");
    await say("build@1#2/app/1:gates", "gates.finished", { stage: "build", component: "app", artifact: "h2", results: [{ id: "tests", level: "block", outcome: "pass", detail: "", components: [], evidence: [] }, { id: "tests-kept", level: "warn", outcome: "fail", detail: "one test is gone: <b>test_old</b>", components: [], evidence: [] }, { id: "review", level: "overridable", outcome: "pass", detail: "Read", components: [], evidence: [], cost_usd: 0.25, remarks: [{ title: "An <i>odd</i> name", text: "Hard to read", proven: true }] }] });
    const ask = (n: number, version: string) => say(`check@1#${n}/approval:waiting`, "waiting", { topic: `check@1#${n}/approval`, workflow: "run", why: "approval", reason: "Approve", artifact: hashOf({ type: "change_set", body: { phase: "All", versions: { app: version } } }), allowed: ["approve", "changes", "stop"] });
    await ask(1, "v2"); await s.enter();
    const run = async () => JSON.parse((await s.go("/data/runs/run")).text) as Run; let r = await run();
    // The page draws every text as text. What it gets must be the exact words, and it must know what is a warning.
    assert.equal(r.changes![0]!.title, "<img src=x onerror=alert(1)>"); assert.equal(r.question!.merges, "factory"); assert.deepEqual(r.question!.answers, ["approve", "changes", "stop"]); assert.ok(Math.abs(Object.values(r.costs).reduce((a, b) => a + b, 0) - 0.55) < 1e-9);
    assert.deepEqual(r.checks!.map((c) => `${c.outcome} ${c.name}`), ["warn Tests that were there before have changed", "pass Tests", "pass Read by a second agent"]); assert.deepEqual(r.remarks, [{ title: "An <i>odd</i> name", text: "Hard to read", proven: true }]);
    assert.deepEqual(r.changes![0]!.since, [{ path: "src/a.js", lines: ["-deux", "+zwei"], bare: true }], "what changed since the version before");
    const file1 = r.evidence![0]!; assert.deepEqual([file1.name, file1.stage, file1.from], ["Conversation", "build", "The agent wrote a change"]);
    const link = `/runs/run/evidence/${file1.id}`, open = async () => { const e = await s.go(`/data${link}`); assert.equal(e.status, 200); assert.match(e.headers["content-type"], /^application\/json/); return JSON.parse(e.text) as Proof; };
    assert.deepEqual(await open(), { name: "Conversation", intact: true, talk: [{ kind: "agent", text: "<script>alert(2)</script>" }] }); assert.equal((await s.go(link)).headers.location, `/#run/evidence/${file1.id}`);
    writeFileSync(s.home.at(file.path), "changed"); assert.deepEqual(await open(), { name: "Conversation", intact: false, text: "changed" });
    for (const at of ["/data/runs/run/evidence/..%2f..%2fweb.key", `/data/runs/run/evidence/${"0".repeat(16)}`, "/runs/run/evidence/..%2f..%2fweb.key"]) assert.equal((await s.go(at)).status, 404, at);
    await say("check@1#1/approval:decided", "decision.made", { topic: "check@1#1/approval", decision: "changes", by: "x", note: "" }); await ask(2, "v9");
    r = await run(); assert.match(r.question!.reason!, /cannot show the exact version/); assert.deepEqual(r.question!.answers, ["stop"]); const form = { topic: r.question!.topic!, artifact: r.question!.artifact! };
    assert.equal((await s.go("/runs/run/decide", { form: { ...form, decision: "approve" } })).status, 409); assert.equal((await s.go("/runs/run/decide", { form: { ...form, decision: "stop" } })).status, 200);
    r = await run(); assert.match(r.outside!, /answer is saved/); assert.equal(r.question, undefined);
  } finally { await s.close(); await l.close(); }
});
test("the stop button has the same guards as an answer, and a second click or an ended run changes nothing", db, async () => {
  const l = await lab({}), s = await site(l);
  try {
    await l.start("fix", "notes"); l.boot(); await l.drive(() => null, { until: (x) => x.state === "waiting" }); await l.stop(); const form = {}, stops = async () => (await l.store.events("run")).filter((e) => e.type === "stop.asked");
    assert.equal((await s.go("/runs/run/stop", { form })).status, 401); await s.enter();
    for (const origin of ["https://evil.example", "null", null]) assert.equal((await s.go("/runs/run/stop", { form, origin })).status, 403, String(origin));
    assert.equal((await s.go("/runs/run/stop", { method: "GET" })).status, 404); assert.equal((await s.go("/runs/nobody/stop", { form })).status, 404); assert.equal((await stops()).length, 0);
    const r = await Promise.all([1, 2].map(() => s.go("/runs/run/stop", { form }))); assert.deepEqual(r.map((x) => x.status), [200, 200]); assert.deepEqual((await stops()).map((e) => e.data.by), ["enrike"]);
    const shown = JSON.parse((await s.go("/data/runs/run")).text) as Run; assert.deepEqual([shown.stopping, shown.state, shown.question], [true, "working", undefined]); assert.match(shown.outside!, /being stopped/);
    l.boot(); await l.drive(() => null); const end = JSON.parse((await s.go("/data/runs/run")).text) as Run; assert.deepEqual([end.stopping, end.state, end.end], [undefined, "stopped", "enrike stopped the run"]);
    const late = await s.go("/runs/run/stop", { form }); assert.equal(late.status, 409); assert.match(late.text, /ended already/);
  } finally { await s.close(); await l.close(); }
});
test("links from messages and from the page before this one still lead to the right place", db, async () => {
  const l = await lab({}), s = await site(l);
  try {
    await l.start("fix", "notes"); await s.enter();
    for (const [from, to] of [["/runs/run", "/#run"], ["/costs", "/#metrics"], ["/costs?month=2026-12", "/#metrics"], ["/costs/runs/run", "/#run/calls"], ["/costs/other/2026-12", "/#calls/2026-12"], ["/new", "/"], ["/app/", "/"], ["/app", "/"]] as const) { const r = await s.go(from); assert.equal(r.status, 303, from); assert.equal(r.headers.location, to, from); }
    for (const at of ["/runs/nobody", "/app//evil.example", "/costs/other", "/data/runs/nobody", "/data/runs/nobody/calls", "/data/costs/2026-13", "/style.css"]) assert.equal((await s.go(at)).status, 404, at);
    const r = await s.go("/runs/run", { cookie: "" }); assert.equal(r.status, 401); assert.match(r.text, /<a href="">Try again/, "a link in another web page brings no cookie, a second try does");
  } finally { await s.close(); await l.close(); }
});
test("a saved file is shown in its own way, and as it is when that is not possible", () => {
  assert.deepEqual(proofOf("change.patch", patch("zwei"), true).files![0]!.lines, ["@1,1", " one", "-two", "+zwei", "+three"]); assert.deepEqual(proofOf("change.patch", "nothing", true), { name: "Patch", intact: true, text: "nothing" });
  const said = [{ type: "user", message: { content: [{ type: "text", text: "Build it" }] } }, { type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command: "ls" } }, { type: "text", text: " " }] } }, { type: "user", message: { content: [{ type: "tool_result", content: [{ text: "a" }, null] }] } }, { type: "x", message: null }].map((x) => JSON.stringify(x)).join("\n");
  assert.deepEqual(proofOf("conversation.jsonl", `${said}\nnot json`, true).talk, [{ kind: "told", text: "Build it" }, { kind: "did", title: "Bash", text: "ls" }, { kind: "got", text: "a\n" }]); assert.equal(proofOf("conversation.jsonl", "not json", true).text, "not json");
});
test("patches are read correctly, and two versions are compared line by line", () => {
  const [f] = readPatch(patch("zwei")); assert.equal(f!.name, "src/a.js"); assert.deepEqual([f!.added, f!.removed], [2, 1]);
  assert.deepEqual(f!.lines.map((x) => [x.kind, x.old, x.now]), [["hunk", null, null], ["same", 1, 1], ["del", 2, null], ["add", null, 2], ["add", null, 3]]);
  assert.deepEqual(between(patch("deux"), patch("zwei")), [{ file: "src/a.js", lines: [{ kind: "del", text: "deux" }, { kind: "add", text: "zwei" }] }]); assert.deepEqual(between(patch("a"), patch("a")), []);
  assert.equal(html`<a title="${'"><x'}">${["<", html`<b>`]}</a>`.text, '<a title="&#34;&#62;&#60;x">&#60;<b></a>');
});
