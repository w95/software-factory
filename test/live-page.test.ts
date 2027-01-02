import "./tidy.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ADMIN, lab, withDesign, yes } from "./lab.ts";
import { hashOf } from "../src/engine/hash.ts";
import { DRAWN } from "../src/fake/fake.ts";
import type { Definition } from "../src/engine/types.ts";
import type { Event } from "../src/engine/store.ts";
import type { Cost } from "../src/runner/gateway.ts";
import { Home } from "../src/runner/home.ts";
import { timesOf, titleOf } from "../src/web/live.ts";
import { web } from "../src/web/server.ts";
import type { Live, Run } from "../ui/src/types.ts";

const db = { skip: ADMIN ? false : "set DATABASE_URL to run this", timeout: 120_000 }, KEY = "a-long-secret-key";
const patch = "diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -4,2 +4,2 @@ start\n one\n-two\n+</script><img src=x onerror=alert(1)>\n";

/** A path that begins with requirements, whose hidden tests also check the change. */
function withRequirements(d: Definition) {
  const gate = { id: "hidden-tests", check: "hidden-tests", run: null, level: "overridable" as const, wait_minutes: 1, watch: false };
  d.stages.define = { id: "define", role: "analyst", output: "requirements", per: "run", gates: [gate], approval: "always", effects: [], repairs: null };
  d.stages.build!.gates.push(gate); d.pipelines.fix = ["define", ...d.pipelines.fix!];
}
/** The factory with a small built page. */
async function site(l: Awaited<ReturnType<typeof lab>>) {
  const app = path.join(l.dir, "app"); mkdirSync(path.join(app, "assets"), { recursive: true });
  writeFileSync(path.join(l.dir, "secret.js"), "outside"); writeFileSync(path.join(app, "index.html"), '<!doctype html>\n<html lang="en"><script src="assets/a.js"></script>'); writeFileSync(path.join(app, "assets/a.js"), "1"); writeFileSync(path.join(app, "notes.txt"), "not served");
  const server = web({ store: l.store, home: new Home(path.join(l.dir, "home")), key: KEY, hosts: ["127.0.0.1"], by: "enrike", app });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`, cookie = (await fetch(`${base}/?key=${KEY}`, { redirect: "manual" })).headers.get("set-cookie")!.split(";")[0]!;
  const go = async (at: string, o: { method?: string; cookie?: string; form?: Record<string, string>; origin?: string } = {}) => { const r = await fetch(base + at, { redirect: "manual", method: o.method ?? (o.form ? "POST" : "GET"), headers: { cookie: o.cookie ?? cookie, origin: o.origin ?? base, ...(o.form ? { accept: "application/json" } : {}) }, ...(o.form ? { body: new URLSearchParams(o.form) } : {}) }); return { status: r.status, text: await r.text(), headers: r.headers }; };
  return { go, cookie, data: async () => JSON.parse((await go("/data")).text) as Live, run: async (id = "run") => JSON.parse((await go(`/data/runs/${id}`)).text) as Run, close: () => { server.closeAllConnections(); server.close(); } };
}

test("the page is served only with the key, only for reading, and only its own files", db, async () => {
  const l = await lab({}), s = await site(l);
  try {
    await l.start("fix", "notes");
    for (const at of ["/", "/assets/a.js", "/data", "/data/runs/run"]) { const r = await s.go(at, { cookie: "" }); assert.equal(r.status, 401, at); assert.doesNotMatch(r.text, /data-factory|notes/); }
    // A preview under the same domain can set a cookie with our name for all names there. It neither opens the page nor locks anybody out.
    const planted = `${s.cookie.split("=")[0]}=planted`; assert.equal((await s.go("/", { cookie: planted })).status, 401);
    for (const both of [`${planted}; ${s.cookie}`, `${s.cookie}; ${planted}`, `${planted}; __Host-${s.cookie}`]) assert.equal((await s.go("/", { cookie: both })).status, 200);
    const page = await s.go("/"); assert.equal(page.status, 200); assert.match(page.text, /^<!doctype html>\n<html data-factory lang="en">/, "the mark says that the factory is real"); assert.equal(page.headers.get("cache-control"), "no-store");
    const policy = page.headers.get("content-security-policy")!; assert.match(policy, /default-src 'none'.*script-src 'self';.*frame-ancestors 'none'/); assert.doesNotMatch(policy, /script-src[^;]*unsafe/);
    assert.match((await s.go("/assets/a.js")).headers.get("content-type")!, /^text\/javascript/);
    for (const at of ["/notes.txt", "/index.html", "/../secret.js", "/%2e%2e/secret.js", "/..%2fsecret.js", "/data/runs/nobody", "/data/runs/run/x", "/data/runs/..%2frun"]) { const r = await s.go(at); assert.equal(r.status, 404, at); assert.doesNotMatch(r.text, /outside|not served/); }
    for (const at of ["/", "/data", "/data/runs/run"]) assert.notEqual((await s.go(at, { method: "POST" })).status, 200, at);
  } finally { s.close(); await l.close(); }
});
test("a real run is shown with what its log says and with nothing else", db, async () => {
  const l = await lab({ script: { faulty: ["build/app"] } }), s = await site(l);
  try {
    let x = await s.data(); assert.deepEqual([x.runs, x.paid, x.costsRead, x.month, x.spent], [[], [], null, null, 0], "an empty factory shows no number that it does not have");
    await l.start("fix", "notes", "", withRequirements); l.boot();
    assert.equal((await l.drive(yes, { until: (w) => w.waiting.length > 0 })).state, "waiting");
    let r = await s.run(); assert.equal(r.state, "waiting"); assert.ok(r.question); assert.match(r.question!.version, /^[0-9a-f]{12}$/);
    x = await s.data(); assert.equal(x.engine, true); assert.equal(x.runs[0]!.short, true); assert.equal(x.runs[0]!.changes, undefined, "the list is short"); assert.equal(x.runs[0]!.question!.version, r.question!.version);
    // An answer counts here too, before the engine takes it.
    const w = (await l.drive(() => null, { until: (v) => v.waiting.length > 0 })).waiting[0]!;
    await l.stop(); await l.store.addDecision("run", w.topic, w.workflow, { id: `web run ${w.topic}`, artifact: w.artifact, by: "enrike", note: "", decision: "approve" });
    r = await s.run(); assert.equal(r.question, undefined); assert.match(r.outside!, /answer is saved/); assert.equal((await s.data()).engine, false);
    l.boot(); assert.equal((await l.drive(yes)).state, "finished");
    const day = new Date().toISOString().slice(0, 10), cost = (o: Partial<Cost>): Cost => ({ key: "1", day, model: "m", run: "run", product: "notes", stage: "build", role: "builder", usd: 0.5, input: 10, output: 2, cache_read: 5, cache_write: 0, ...o });
    await l.store.saveCosts([cost({}), cost({ key: "2", run: "elsewhere", stage: "", role: "", usd: 0.25 })]);
    r = await s.run(); x = await s.data(); const p = x.projects.find((y) => y.id === "notes")!, f = x.flows.find((y) => y.id === r.flow)!, m = x.months[0]!;
    assert.equal(r.state, "finished"); assert.ok(r.ended); assert.equal(r.merged, true); assert.ok(p.flows.includes(f.id)); assert.deepEqual(f.steps.map((y) => y.id), r.path); assert.equal(f.ended, 1); assert.equal(p.budget, null);
    assert.ok(r.requirements!.acceptance.some((a) => a.id === "AC-2")); assert.ok(r.log.length > 5); assert.ok(r.repairs! >= 1, "the change that the hidden tests stopped was made again");
    assert.deepEqual([m.usd, m.other, m.products[0]!.usd, m.products[0]!.merged], [0.75, 0.25, 0.5, 1]); assert.deepEqual(x.paid.map((y) => y.run).sort(), ["", "run"]); assert.ok(x.costsRead);
    assert.ok(x.checks.some((c) => c.stopped > 0)); assert.deepEqual(x.overrides, {}); assert.ok(x.roles.some((y) => y.id === "builder" && y.jobs! > y.first!));
    const names = JSON.stringify(p.components); assert.ok(!names.includes("value"), "only the names of secrets");
  } finally { s.close(); await l.close(); }
});
test("a hostile change is text, and a check that could not run is not a pass", db, async () => {
  const l = await lab({}), s = await site(l), say = (key: string, type: string, data: object) => l.store.append("run", key, type, data);
  const built = (n: number) => say(`build@1#${n}/app/1:agent`, "agent.finished", { stage: "build", component: "app", cost_usd: 0.1, evidence: [], artifact: { type: "change", hash: `h${n}`, body: { version: `v${n}`, patch, title: "<img src=x>", summary: "Said" } } });
  const checked = (n: number, outcome: string) => say(`build@1#${n}/app/1:gates`, "gates.finished", { stage: "build", component: "app", artifact: `h${n}`, results: [{ id: "tests", level: "block", outcome, detail: outcome, components: [], evidence: [] }, { id: "review", level: "warn", outcome: "skipped", detail: "", components: [], evidence: [] }] });
  try {
    await l.start("fix", "notes"); await say("run:started", "run.started", {}); await built(1); await checked(1, "error");
    let r = await s.run(), x = await s.data(); assert.deepEqual(r.checks!.map((c) => c.outcome), ["error"]); assert.deepEqual([x.checks[0]!.unsure, x.checks[0]!.ran], [1, 1], "skipped is not counted, and an error is no pass");
    assert.equal(r.changes![0]!.title, "<img src=x>"); assert.deepEqual(r.changes![0]!.files[0]!.lines, ["@4,4", " one", "-two", "+</script><img src=x onerror=alert(1)>"]);
    await built(2); r = await s.run(); assert.equal(r.changes![0]!.version, "v2"); assert.deepEqual(r.changes![0]!.since, [], "the same code on a newer main branch"); assert.ok(!r.checks?.length, "the result of the old version is not shown next to the new one");
    assert.match((await s.go("/data/runs/run")).headers.get("content-type")!, /^application\/json/);
  } finally { s.close(); await l.close(); }
});
test("a run is started, corrected and approved from the page, and each answer counts for what was shown", db, async () => {
  const l = await lab({}), s = await site(l), post = async (at: string, form: Record<string, string>, o = {}) => { const r = await s.go(at, { form, ...o }); return { status: r.status, body: JSON.parse(r.text) as { id?: string; problem?: string } }; };
  try {
    const { definition: d, version } = (await import("../src/engine/definition.ts")).loadDefinition(path.resolve(import.meta.dirname, "../examples")); await l.store.publish(version, d);
    const way = (await s.data()).starts.find((x) => x.product === "notes" && x.target.endsWith(" fix"))!; assert.equal(way.merges, "factory"); assert.equal(way.askAt, d.limits.max_cost_usd);
    for (const form of [{ request: " ", target: way.target }, { request: "x", target: "0 notes fix" }, { request: "x", target: `${version} notes toString` }]) { const r = await post("/runs", form); assert.equal(r.status, 400); assert.ok(r.body.problem); }
    for (const origin of ["https://evil.example", "https://x.preview.example.com", "https://x-preview.example.com", "null", ""]) for (const at of ["/runs", "/runs/run/decide", "/runs/run/preview"]) assert.equal((await post(at, { request: "x", target: way.target }, { origin })).status, 403, `${at} from ${origin}`); assert.equal((await post("/runs", { request: "x", target: way.target }, { cookie: "" })).status, 401); assert.equal((await s.data()).runs.length, 0);
    const id = (await post("/runs", { request: "Say hello", target: way.target })).body.id!; assert.equal((await s.run(id)).flow, way.flow); l.boot();
    const wait = async (not = "") => { for (let n = 0; n < 400; n++) { const q = (await s.run(id)).question; if (q && q.artifact !== not) return q; await new Promise((r) => setTimeout(r, 25)); } throw new Error(l.errors()); };
    const say = (q: { topic?: string; artifact?: string }, decision: string, note = "") => post(`/runs/${id}/decide`, { topic: q.topic!, artifact: q.artifact!, decision, note });
    const old = await wait(); assert.deepEqual(old.answers, ["approve", "changes", "stop"]); assert.equal((await say(old, "changes")).status, 400, "a correction needs words"); assert.equal((await say(old, "override")).status, 400);
    assert.equal((await say(old, "changes", "Shorter")).status, 200); const now = await wait(old.artifact);
    assert.equal((await say(old, "approve")).status, 409, "an old version cannot be approved"); assert.equal((await say({ topic: now.topic, artifact: old.artifact }, "approve")).status, 409); assert.equal(l.world().length, 0);
    const two = await Promise.all([say(now, "approve"), say(now, "approve")]); assert.ok(two.some((r) => r.status === 200)); assert.equal((await l.drive(() => null, { run: id })).state, "finished"); assert.equal(l.world().length, 2);
    assert.ok((await l.store.events(id)).filter((e) => e.type === "decision.made").every((e) => e.data.by === "enrike"));
  } finally { s.close(); await l.close(); }
});
test("next to an approval stands only what it covers, and what cannot be shown exactly cannot be approved", db, async () => {
  const l = await lab({}), s = await site(l), say = (key: string, type: string, data: object) => l.store.append("run", key, type, data);
  const built = (at: number, version: string) => say(`build@${at}#1/app/1:agent`, "agent.finished", { stage: "build", component: "app", cost_usd: 0, evidence: [], artifact: { type: "change", hash: version, body: { version, patch, title: version, summary: "" } } });
  const ask = (n: number, version: string) => say(`check@2#${n}/approval:waiting`, "waiting", { topic: `check@2#${n}/approval`, workflow: "run", why: "approval", reason: "", artifact: hashOf({ type: "change_set", body: { phase: "Two", versions: { app: version } } }), allowed: ["approve", "changes", "stop"] });
  try {
    await l.start("fix", "notes"); await say("run:started", "run.started", {}); await say("plan#1/1:agent", "agent.finished", { stage: "plan", component: null, cost_usd: 0, evidence: [], artifact: { type: "plan", hash: "p", body: { phases: ["One", "Two"].map((name) => ({ name, changes: [{ component: "app", task: "Do it" }] })) } } });
    await built(1, "v1"); await built(2, "v2"); await ask(1, "v2"); let r = await s.run(); assert.deepEqual(r.changes!.map((c) => c.version), ["v2"]); assert.equal(r.changes![0]!.since, undefined, "another phase is not a version before"); assert.deepEqual(r.question!.answers, ["approve", "changes", "stop"]);
    await say("check@2#1/approval:decided", "decision.made", { topic: "check@2#1/approval", decision: "changes", by: "x", note: "" }); await ask(2, "v9"); r = await s.run();
    assert.deepEqual(r.question!.answers, ["stop"]); assert.match(r.question!.reason!, /cannot show the exact version/); assert.equal((await s.go("/runs/run/decide", { form: { topic: r.question!.topic!, artifact: r.question!.artifact!, decision: "approve" } })).status, 409);
  } finally { s.close(); await l.close(); }
});
test("time is work or waiting, and a title is the first sentence", () => {
  const e = (min: number, key: string, type: string, data = {}) => ({ key, type, data, at: new Date(Date.UTC(2026, 0, 1, 0, min)) }) as unknown as Event;
  const t = timesOf("run", [e(0, "run:started", "run.started"), e(10, "plan#1/1:agent", "agent.finished", { stage: "plan" }), e(11, "a", "waiting", { topic: "plan#1/approval" }), e(41, "b", "decision.made", { topic: "plan#1/approval" }), e(46, "build@1#1/app/1:agent", "agent.finished", { stage: "build" }), e(50, "run:ended", "run.ended")]);
  assert.deepEqual(t, { plan: [11, 30], build: [5, 0] });
  assert.equal(titleOf("Show the total. And more\nlines"), "Show the total"); assert.equal(titleOf(`${"long ".repeat(40)}`).length <= 90, true);
});
test("an approved design is next to what was built, what needs a look says so, and a picture is served only if the log names it", db, async () => {
  const l = await lab({}), s = await site(l), home = new Home(path.join(l.dir, "home")), say = (key: string, type: string, data: object) => l.store.append("run", key, type, data as any);
  const png = (n: number) => Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.from([n])]), gate = (id: string, o: object) => ({ id, level: "block", outcome: "pass", detail: "", components: [], evidence: [], ...o });
  const drawn = (n: number, hash: string, title: string) => say(`design#${n}/1:agent`, "agent.finished", { stage: "design", component: null, cost_usd: 0, evidence: [], artifact: { type: "design", hash, body: { ...DRAWN, title } } });
  try {
    await l.start("fix", "notes", "", withDesign); await say("run:started", "run.started", {});
    const old = home.save("run/a", "approved-note-open.png", png(0)), a = home.save("run/b", "approved-note-open.png", png(1)), b = home.save("run/c", "built-note-open.png", png(2)), loose = home.save("run/d", "approved-x.png", png(3));
    await drawn(1, "d1", "Old"); await say("design#1/1:gates", "gates.finished", { stage: "design", component: null, artifact: "d1", results: [gate("prototype", { evidence: [old] })] });
    await drawn(2, "d2", "New"); await say("design#2/1:gates", "gates.finished", { stage: "design", component: null, artifact: "d2", results: [gate("prototype", { evidence: [a] })] });
    await say("design#2/approval:waiting", "waiting", { topic: "design#2/approval", workflow: "run", why: "approval", reason: "", artifact: "d2", allowed: ["approve", "changes", "stop"] });
    let r = await s.run(); assert.equal(r.question!.kind, "design"); assert.deepEqual(r.question!.answers, ["approve", "changes", "stop"]); assert.equal(r.document, undefined); assert.equal(r.design!.title, "New"); assert.equal(r.design!.compared, undefined);
    assert.equal(r.design!.states[0]!.approved, a.sha256.slice(0, 16), "the picture of this version, not of the one before"); assert.equal(r.design!.states[1]!.approved, undefined); assert.equal(r.design!.states[1]!.phone, true); assert.deepEqual(r.design!.flows[0]!.steps, ["Click “Share”. It leads to “Not yours”."]);
    assert.ok((await s.data()).runs[0]!.design, "the list needs it for its words");
    await say("design#2/approval:decided", "decision.made", { topic: "design#2/approval", decision: "approve", by: "x", note: "" });
    await say("plan#1/1:agent", "agent.finished", { stage: "plan", component: null, cost_usd: 0, evidence: [], artifact: { type: "plan", hash: "p", body: { phases: [{ name: "All", changes: [{ component: "app", task: "Do it" }] }] } } });
    await say("build@1#1/app/1:agent", "agent.finished", { stage: "build", component: "app", cost_usd: 0, evidence: [], artifact: { type: "change", hash: "h1", body: { version: "v1", patch, title: "T", summary: "" } } });
    await say("build@1#1/app/1:gates", "gates.finished", { stage: "build", component: "app", artifact: "h1", results: [gate("design-match", { level: "overridable", outcome: "fail", detail: "x", evidence: [b], remarks: [{ title: "t", text: "the words are missing", state: "note-open" }, { title: "Please check", text: "m", state: "note-denied" }] })] });
    await say("check@1#1/approval:waiting", "waiting", { topic: "check@1#1/approval", workflow: "run", why: "approval", reason: "", artifact: hashOf({ type: "change_set", body: { phase: "All", versions: { app: "v1" } } }), allowed: ["approve", "changes", "stop"] });
    r = await s.run(); assert.equal(r.question!.kind, "change"); assert.equal(r.design!.compared, true); const [one, two] = r.design!.states; assert.deepEqual([one!.approved, one!.built, one!.problem], [a.sha256.slice(0, 16), b.sha256.slice(0, 16), "the words are missing"]); assert.deepEqual([two!.problem, two!.manual], [undefined, "It needs a second person"]);
    assert.ok(r.evidence!.some((e) => e.id === one!.built && e.picture && e.name === "Built: note-open"));
    const at = (h: string) => s.go(`/data/runs/run/evidence/${h.slice(0, 16)}`), shown = await at(b.sha256); assert.equal(shown.status, 200); assert.equal(shown.headers.get("content-type"), "image/png"); assert.equal(shown.headers.get("x-content-type-options"), "nosniff");
    assert.equal((await at(loose.sha256)).status, 404, "it is on the machine, but the log does not name it"); assert.equal((await s.go(`/data/runs/run/evidence/${b.sha256.slice(0, 16)}`, { cookie: "" })).status, 401);
    writeFileSync(home.at(b.path), png(9)); assert.equal((await at(b.sha256)).status, 409, "a picture that was changed is not shown");
    await say("odd", "agent.finished", { stage: "design", component: null, cost_usd: 0, evidence: [], artifact: { type: "design", hash: "d3", body: { screens: [{ states: [{ id: 5 }] }] } } }); assert.equal((await s.go("/data/runs/run")).status, 200, "an answer can have any shape");
  } finally { s.close(); await l.close(); }
});
