import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { request as raw } from "node:http";
import path from "node:path";
import { ADMIN, lab, sleep } from "./lab.ts";
import { hashOf } from "../src/engine/hash.ts";
import { Home } from "../src/runner/home.ts";
import { between, readPatch } from "../src/web/diff.ts";
import { html } from "../src/web/html.ts";
import { web } from "../src/web/server.ts";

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
const field = (text: string, name: string) => text.match(new RegExp(`name="${name}" value="([^"]*)"`))![1]!.replaceAll(/&#(\d+);/g, (_, n) => String.fromCharCode(n));

test("a whole run is started, corrected and approved on the page", db, async () => {
  const l = await lab({}), s = await site(l);
  try {
    const { definition: d, version } = (await import("../src/engine/definition.ts")).loadDefinition(path.resolve(import.meta.dirname, "../examples"));
    await l.store.publish(version, d); l.boot(); await s.enter();
    assert.match((await s.go("/")).text, /0 of 3 places in use\. This month: \$0\.00 spent, no limit set/);
    assert.match((await s.go("/new")).text, /What should be built/);
    assert.equal((await s.go("/runs", { form: { request: "", target: `${version} notes fix` } })).status, 400);
    const made = await s.go("/runs", { form: { request: "Say <b>hello</b>", target: `${version} notes fix` } }); assert.equal(made.status, 303);
    const at = made.headers.location, id = at.split("/").at(-1);
    const wait = async (topic: RegExp) => { for (let n = 0; n < 400; n++) { const p = await s.go(at); if (p.text.includes('name="topic"') && topic.test(field(p.text, "topic"))) return p.text; await sleep(50); } throw new Error(`no question ${topic}: ${l.errors()}`); };
    let page = await wait(/check@1#1/); assert.ok(!page.includes("<b>hello</b>")); assert.match(page, /Say &#60;b&#62;hello/);
    assert.match((await s.go("/")).text, /One thing waits for you/);
    assert.equal((await s.go(`${at}/decide`, { form: { topic: field(page, "topic"), artifact: field(page, "artifact"), decision: "changes", note: " " } })).status, 400, "a correction needs words");
    assert.equal((await s.go(`${at}/decide`, { form: { topic: field(page, "topic"), artifact: field(page, "artifact"), decision: "changes", note: "Shorter" } })).status, 303);
    const old = page; page = await wait(/check@1#2/);
    assert.equal((await s.go(`${at}/decide`, { form: { topic: field(old, "topic"), artifact: field(old, "artifact"), decision: "approve" } })).status, 409, "an old page cannot approve");
    assert.equal((await s.go(`${at}/decide`, { form: { topic: field(page, "topic"), artifact: "0".repeat(64), decision: "approve" } })).status, 409, "another version cannot be approved");
    assert.equal(l.world().length, 0);
    const yes = { form: { topic: field(page, "topic"), artifact: field(page, "artifact"), decision: "approve" } }, two = await Promise.all([s.go(`${at}/decide`, yes), s.go(`${at}/decide`, yes)]);
    assert.ok(two.some((r) => r.status === 303));
    assert.equal((await l.drive(() => null, { run: id })).state, "finished");
    assert.equal(l.world().length, 2); assert.ok((await l.store.events(id)).filter((e) => e.type === "decision.made").every((e) => e.data.by === "enrike"));
    assert.match((await s.go(at)).text, /Finished/);
    await l.stop(); assert.match((await s.go("/")).text, /engine is not running/);
  } finally { await s.close(); await l.close(); }
});
test("without the key, under another name, or from another page, nothing is shown or saved", db, async () => {
  const l = await lab({}), s = await site(l);
  try {
    await l.start("fix", "notes"); l.boot(); const w = (await l.drive(() => null, { until: (x) => x.state === "waiting" })).waiting[0]!, form = { topic: w.topic, artifact: w.artifact, decision: "approve" };
    for (const at of ["/", "/new", "/runs/run", "/changes"]) { const r = await s.go(at); assert.equal(r.status, 401, at); assert.doesNotMatch(r.text, /notes|Waits/i); }
    assert.equal((await s.go("/?key=wrong")).status, 403); assert.equal((await s.go("/runs/run/decide", { form })).status, 401);
    await s.enter();
    assert.equal((await s.go("/", { host: "evil.example" })).status, 421); assert.equal((await s.go(`/?key=${KEY}`, { host: "evil.example" })).status, 421);
    for (const origin of ["https://evil.example", "null", null]) assert.equal((await s.go("/runs/run/decide", { form, origin })).status, 403, String(origin));
    assert.equal((await s.go("/runs/run/decide", { method: "GET" })).status, 404);
    assert.equal((await l.store.decisionIds("run")).length, 0); assert.equal(l.world().length, 0);
    const p = await s.go("/runs/run"); assert.match(p.headers["content-security-policy"], /default-src 'none'.*script-src 'self'.*frame-ancestors 'none'/); assert.ok(!/<script(?! src="\/page)|onclick=|style="/.test(p.text));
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
    let p = (await s.go("/runs/run")).text;
    assert.ok(!/<img|<script>alert/.test(p)); assert.match(p, /Approve and merge/); assert.match(p, /Read this first[\s\S]*Tests that were there before have changed[\s\S]*test_old[\s\S]*odd[\s\S]*Proven, but rare[\s\S]*Hard to read[\s\S]*Passed: [^<]*Read by a second agent/); assert.match(p, /Read what the checks found/); assert.ok(!/<i>odd|<b>test_old/.test(p)); assert.match(p, /\$0\.45/); assert.match(p, /Changed since the version before[\s\S]*zwei[\s\S]*The full change/);
    const link = p.match(/\/runs\/run\/evidence\/[0-9a-f]{16}/)![0]; let e = await s.go(link); assert.match(e.text, /same as when it was saved/); assert.ok(!e.text.includes("<script>alert"));
    writeFileSync(s.home.at(file.path), "changed"); assert.match((await s.go(link)).text, /different from when it was saved/);
    assert.equal((await s.go("/runs/run/evidence/..%2f..%2fweb.key")).status, 404);
    await say("check@1#1/approval:decided", "decision.made", { topic: "check@1#1/approval", decision: "changes", by: "x", note: "" }); await ask(2, "v9");
    p = (await s.go("/runs/run")).text; assert.match(p, /cannot show the exact version/); assert.doesNotMatch(p, /value="approve"/);
    assert.equal((await s.go("/runs/run/decide", { form: { topic: field(p, "topic"), artifact: field(p, "artifact"), decision: "approve" } })).status, 409);
    assert.equal((await s.go("/runs/run/decide", { form: { topic: field(p, "topic"), artifact: field(p, "artifact"), decision: "stop" } })).status, 303);
    const after = (await s.go("/runs/run")).text; assert.match(after, /Your answer is saved/); assert.doesNotMatch(after, /name="decision"/); assert.match((await s.go("/")).text, /Nothing waits for you/);
  } finally { await s.close(); await l.close(); }
});
test("patches are read correctly, and two versions are compared line by line", () => {
  const [f] = readPatch(patch("zwei")); assert.equal(f!.name, "src/a.js"); assert.deepEqual([f!.added, f!.removed], [2, 1]);
  assert.deepEqual(f!.lines.map((x) => [x.kind, x.old, x.now]), [["hunk", null, null], ["same", 1, 1], ["del", 2, null], ["add", null, 2], ["add", null, 3]]);
  assert.deepEqual(between(patch("deux"), patch("zwei")), [{ file: "src/a.js", lines: [{ kind: "del", text: "deux" }, { kind: "add", text: "zwei" }] }]); assert.deepEqual(between(patch("a"), patch("a")), []);
  assert.equal(html`<a title="${'"><x'}">${["<", html`<b>`]}</a>`.text, '<a title="&#34;&#62;&#60;x">&#60;<b></a>');
});
