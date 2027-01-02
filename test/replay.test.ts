import "./tidy.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { ADMIN, lab, yes } from "./lab.ts";

const db = { skip: ADMIN ? false : "set DATABASE_URL to run this", timeout: 120_000 };
/**
 * Three runs that an engine from before 1 January 2027 left waiting, with the steps that it had written down. "broken" has a check that cannot
 * run, which that engine gave to the builder twice. "repaired" and "halted" had one repair and wait for an approval. An engine of the same
 * ENGINE_VERSION must be able to go on with them.
 */
async function old(script: object = {}, file = "engine-3", more: { worker?: string; crashes?: string } = {}) {
  const l = await lab({ script, faultMs: 0, ...more }); l.boot();
  // The new engine makes its tables first.
  for (;;) { try { if (await l.store.engineRuns() && (await l.store.pool.query("SELECT 1 FROM dbos.queues LIMIT 1")).rowCount) break; } catch { /* not yet */ } await new Promise((r) => setTimeout(r, 50)); }
  await l.stop();
  const tables = JSON.parse(gunzipSync(readFileSync(path.join(import.meta.dirname, `fixtures/${file}.json.gz`))).toString()) as Record<string, object[]>;
  try { for (const [name, rows] of Object.entries(tables)) await l.store.pool.query(`INSERT INTO ${name} SELECT * FROM jsonb_populate_recordset(NULL::${name}, $1::jsonb)`, [JSON.stringify(rows)]); } catch (e) { await l.close(); throw e; }
  await l.store.pool.query("SELECT setval('factory.events_seq_seq', (SELECT max(seq) FROM factory.events))");
  return l;
}
test("an engine goes on with runs that an older one left behind, and does nothing twice", db, async () => {
  const l = await old();
  try {
    const before = await Promise.all(["broken", "repaired"].map((r) => l.store.events(r))); l.boot();
    const s = await l.drive((w) => ({ decision: w.why === "blocked" ? "override" : "approve" }), { run: "broken" }); assert.equal(s.state, "finished", s.detail);
    const other = await l.drive(yes, { run: "repaired" }); assert.equal(other.state, "finished", other.detail);
    assert.deepEqual(l.calls(), [], "every agent had finished already"); assert.deepEqual(l.world().map((w) => w.effect), ["merge", "deploy", "merge", "deploy"]);
    for (const [n, run] of ["broken", "repaired"].entries()) assert.deepEqual((await l.store.events(run)).slice(0, before[n]!.length), before[n]);
    assert.equal(l.starts(), 2); assert.equal(l.errors(), "");
  } finally { await l.close(); }
});
test("after a hint on such a run, the work goes on by the new rules", db, async () => {
  const l = await old({ plan: { phases: [{ name: "All", changes: [{ component: "app", task: "Do it" }] }] } });
  try {
    l.boot(); const s = await l.drive((w) => (w.why === "blocked" ? { decision: "retry" } : null), { run: "broken", until: (x) => x.waiting.some((w) => w.why === "fault") });
    assert.match(s.waiting[0]!.reason, /fault of the factory/); assert.equal(l.calls().length, 1);
  } finally { await l.close(); }
});
test("a run that an older engine left behind can be stopped", db, async () => {
  const l = await old();
  try {
    assert.equal(await l.store.askStop("halted", "enrike"), true); l.boot(); const s = await l.drive(() => null, { run: "halted" }); assert.equal(s.state, "stopped", s.detail); assert.match(s.detail, /^enrike stopped the run\./);
    assert.deepEqual([l.calls(), l.world(), l.errors()], [[], [], ""]);
  } finally { await l.close(); }
});

/**
 * Runs that the engine of main left waiting in or right after the design stage, before pull request 43 was merged. It wrote them with paused-worker.ts, in
 * the path "screens" of linkding with a made-up product. Their requirements were approved without "new_from".
 * drawn: the design waits for an approval. redrawn: the same, after it was sent back once. restarted: the same, after an attempt that was written down with $0
 * because the engine was killed under it. planned: the design is approved and the plan waits. failed: no attempt brought a design (one with $0, two
 * that were paid). broke: the check of the prototype broke twice.
 */
const DRAWING = { drawn: ["design#1"], redrawn: ["design#2"], restarted: ["design#1"], planned: [], failed: ["design#1/3/blocked", "design#1"], broke: ["design#1/2/blocked", "design#1"] } as Record<string, string[]>;
const paused = (script: object = {}, crashes = "") => old({ plan: { phases: [{ name: "All", changes: [{ component: "app", task: "Do it" }] }] }, ...script }, "engine-3-design", { worker: "paused-worker.ts", crashes });
type Lab = Awaited<ReturnType<typeof paused>>;
/** What DBOS wrote down of the old steps, and what became of every workflow. */
const steps = async (l: Lab) => new Map((await l.store.pool.query("SELECT workflow_uuid || ' ' || function_id AS id, function_name || ' ' || coalesce(output, '') || coalesce(error, '') AS what FROM dbos.operation_outputs")).rows.map((r) => [r.id, r.what]));
const ends = async (l: Lab) => (await l.store.pool.query("SELECT DISTINCT status FROM dbos.workflow_status")).rows.map((r) => r.status);
const logs = async (l: Lab) => Object.fromEntries(await Promise.all(Object.keys(DRAWING).map(async (r) => [r, await l.store.events(r)] as const)));
/** Nothing old was changed, no attempt was paid for twice, and DBOS has nothing to complain about. */
async function whole(l: Lab, events: Awaited<ReturnType<typeof logs>>, was: Map<string, string>) {
  for (const [run, before] of Object.entries(events)) assert.deepEqual((await l.store.events(run)).slice(0, before.length), before, run);
  const now = await steps(l); for (const [id, what] of was) assert.equal(now.get(id), what, id);
  const paid = Object.values(events).flat().filter((e) => e.type === "agent.finished").map((e) => `${e.run}/${e.key.replace(/:agent$/, "")}`), keys: string[] = l.calls().map((c) => c.key); assert.equal(new Set([...paid, ...keys]).size, paid.length + keys.length, "each attempt once");
  assert.equal(l.errors(), ""); assert.deepEqual(await ends(l), ["SUCCESS"]);
}
const retry = (w: { why: string }) => ({ decision: w.why === "blocked" ? "retry" : "approve" });

test("a run that waits in the design stage goes on to its end, and its old hidden tests still decide", db, async () => {
  const l = await paused({ faulty: ["build/app"] });
  try {
    const events = await logs(l), was = await steps(l); l.boot();
    await Promise.all(Object.entries(DRAWING).map(async ([run, first]) => {
      const asked: string[] = [], s = await l.drive((w) => { asked.push(w.topic); return retry(w); }, { run }); assert.equal(s.state, "finished", `${run}: ${s.detail}`);
      assert.deepEqual(asked, [...first.map((t) => (t.includes("/") ? t : `${t}/approval`)), "plan#1/approval", "ship@1#1/approval"], run);
      const calls = l.calls().filter((c) => c.input.run === run), drawn = run === "failed" ? ["design#1/4"] : run === "broke" ? ["design#1/3"] : [];
      assert.deepEqual(calls.map((c) => c.key), [...drawn, ...(run === "planned" ? [] : ["plan#1/1"]), "build@1#1/app/1", "build@1#1/app/2"].map((k) => `${run}/${k}`));
      assert.deepEqual(l.world().filter((w) => w.key.startsWith(`${run}/`)).map((w) => w.effect), ["pull-request", "merge"], run);
      // The requirements have no "new_from". The builder reads what is not met and nothing else, and a person reads which step.
      const log = await l.store.events(run), tried = log.filter((e) => e.type === "gate.result" && e.data.id === "hidden-tests" && e.key.startsWith("build")).map((e) => e.data as any); assert.deepEqual(tried.map((r) => r.outcome), ["fail", "pass"]);
      assert.match(calls.at(-1)!.input.feedback, /- AC-2: Nobody else can read it\./); assert.match(tried[0].remarks[0].text, /^Failed at step 1: status 200, expected 404\. The agent was only told that AC-2 is not met/);
      assert.doesNotMatch(JSON.stringify(calls), /hidden-path|hidden-value|new_from/); for (const c of calls.slice(drawn.length)) assert.equal(c.input.earlier.design.type, "design");
      const before = events[run]!.reduce((n, e) => n + Number(e.data.cost_usd ?? 0), 0); assert.equal(s.cost_usd, Math.round((before + calls.length * 0.1 + 0.25) * 100) / 100, `${run}: each attempt and one review`);
    }));
    await whole(l, events, was);
  } finally { await l.close(); }
});
test("kills after such a pause lose nothing and pay nothing twice", db, async () => {
  const l = await paused({}, "^(decided|decision sent|agent) .*(design|plan)#");
  try {
    const events = await logs(l), was = await steps(l); l.boot();
    await Promise.all(Object.keys(DRAWING).map(async (run) => { const s = await l.drive(retry, { run }); assert.equal(s.state, "finished", `${run}: ${s.detail}`); }));
    assert.ok(l.starts() > 12, String(l.starts())); assert.equal(l.world().length, 12);
    const done = (await Promise.all(Object.keys(DRAWING).map(async (run) => (await l.store.events(run)).slice(events[run]!.length).filter((e) => e.type === "agent.finished").map((e) => `${run}/${e.key}`)))).flat(); assert.equal(done.length, 13); assert.equal(new Set(done).size, 13);
    for (const [run, before] of Object.entries(events)) assert.deepEqual((await l.store.events(run)).slice(0, before.length), before); const now = await steps(l); for (const [id, what] of was) assert.equal(now.get(id), what, id); assert.deepEqual(await ends(l), ["SUCCESS"]);
  } finally { await l.close(); }
});
test("such a run ends with the answer stop, and with the stop button at every one of these pauses", db, async () => {
  const l = await paused();
  try {
    const events = await logs(l), was = await steps(l), answered = ["failed", "broke"], pressed = ["drawn", "redrawn", "restarted", "planned"]; for (const run of pressed) assert.equal(await l.store.askStop(run, "enrike"), true);
    l.boot(); for (const run of answered) { const s = await l.drive(() => ({ decision: "stop" }), { run }); assert.deepEqual([s.state, s.detail], ["stopped", ""]); }
    for (const run of pressed) { const s = await l.drive(() => null, { run }); assert.deepEqual([s.state, s.detail], ["stopped", "enrike stopped the run."]); }
    assert.deepEqual([l.calls(), l.world()], [[], []]); await whole(l, events, was);
  } finally { await l.close(); }
  const other = await paused();
  try {
    for (const run of ["failed", "broke"]) await other.store.askStop(run, "enrike"); other.boot();
    for (const run of ["failed", "broke"]) { const s = await other.drive(() => null, { run }); assert.deepEqual([s.state, s.detail], ["stopped", "enrike stopped the run."]); } assert.deepEqual([other.calls(), other.world(), other.errors()], [[], [], ""]);
  } finally { await other.close(); }
});
