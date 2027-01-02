import "./tidy.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { ADMIN, lab, sleep, yes } from "./lab.ts";
import path from "node:path";
import { readLines } from "../src/fake/fake.ts";
import type { Definition } from "../src/engine/types.ts";
import { statusOf } from "../src/engine/status.ts";
import type { Event } from "../src/engine/store.ts";
import { runOf } from "../src/web/live.ts";
import { viewOf } from "../src/web/view.ts";

const db = { skip: ADMIN ? false : "set DATABASE_URL to run this", timeout: 120_000 };
type Lab = Awaited<ReturnType<typeof lab>>;
const it = (name: string, setup: Parameters<typeof lab>[0], fn: (l: Lab) => Promise<void>) => test(name, db, async () => { const l = await lab(setup); try { await fn(l); } finally { await l.close(); } });
const one = { phases: [{ name: "All", changes: [{ component: "app", task: "Do it" }] }] };
const stop = (l: Lab, run = "run") => l.store.askStop(run, "enrike");
/** Waits until the log holds something. */
const seen = async (l: Lab, is: (e: Event) => boolean, run = "run") => { for (let n = 0; n < 1500; n++) { if ((await l.store.events(run)).some(is)) return; await sleep(10); } throw new Error(`never happened\n${l.errors()}`); };
const began = (stage: string, what = "agent") => (e: Event) => e.type === "work.started" && e.key.startsWith(stage) && e.key.endsWith(`:${what}:begun`);
/** The run is stopped, and nothing of it is left: no work, no money set aside, nothing in the queue. */
async function stopped(l: Lab, run = "run", ms = 20_000) {
  const s = await l.drive(() => null, { run, ms }); assert.equal(s.state, "stopped", s.detail); assert.equal(s.stopping, false); assert.match(s.detail, /^enrike stopped the run\./);
  assert.equal((await l.store.pool.query("SELECT 1 FROM factory.work WHERE run = $1", [run])).rowCount, 0);
  for (let n = 0; ; n++) { const { rows } = await l.store.pool.query("SELECT workflow_uuid, status FROM dbos.workflow_status WHERE (workflow_uuid = $1 OR workflow_uuid LIKE $1 || '/%') AND status IN ('ENQUEUED', 'PENDING')", [run]); if (!rows.length) break; if (n > 100) assert.deepEqual(rows, []); await sleep(20); }
  assert.ok(Math.abs((await l.store.spent(run)).usd - s.cost_usd) < 0.006); return s;
}
const page = async (l: Lab, run = "run") => { const row = (await l.store.run(run))!, d = await l.store.definition(row.definition), events = await l.store.events(run); return runOf({ row, d, events, v: viewOf(row, d, events) }, false); };

it("stopping a run that waits for a person answers its question, and a second click changes nothing", { script: { plan: one } }, async (l) => {
  await l.start("fix", "notes"); l.boot(); await l.drive(() => null, { until: (s) => s.state === "waiting" });
  assert.deepEqual(await Promise.all([stop(l), stop(l)]), [true, true]); const between = await page(l); if (!between.ended) { assert.equal(between.stopping, true); assert.equal(between.question, undefined); assert.equal(between.state, "working"); }
  await stopped(l); const events = await l.store.events("run"); assert.equal(events.filter((e) => e.type === "stop.asked").length, 1); assert.equal(events.filter((e) => e.type === "decision.made").length, 1);
  assert.equal(await stop(l), false, "a run that ended refuses it"); assert.equal((await l.store.events("run")).length, events.length); assert.equal(l.world().length, 0); assert.equal((await page(l)).stopping, undefined);
});
it("an agent that works is ended, and what it cost is counted once", { script: { plan: one, slow_ms: 1500 } }, async (l) => {
  await l.start("fix", "notes"); l.boot(); await seen(l, began("build")); const at = Date.now(); await stop(l);
  const s = await stopped(l); assert.ok(Date.now() - at < 1400, "it did not wait for the agent"); assert.equal(s.cost_usd, 0.15, "a plan for 0.10 and the part of the builder");
  const end = (await l.store.events("run")).filter((e) => e.type === "agent.finished").at(-1)!; assert.deepEqual([end.data.stopped, end.data.fault], [true, undefined]);
  const p = await page(l); assert.ok(p.log.some((e) => e.text === "The agent was stopped" && e.tone === "warn")); assert.ok(p.log.some((e) => e.text === "enrike asked to stop the run")); assert.match(p.end!, /enrike stopped the run/);
});
it("work in the queue does not wait for a place only to end", { script: { plan: one, slow_ms: 2500 } }, async (l) => {
  await l.store.setLimits({ repair_rounds: 2, max_cost_usd: 25, context_chars: 1000, max_sandboxes: 1 });
  await l.start("fix", "notes", "", () => {}, "busy"); l.boot(); await seen(l, began("plan"), "busy"); await l.start("fix", "notes");
  await seen(l, (e) => e.type === "work.queued"); await sleep(200); assert.equal(statusOf(await l.store.events("run")).state, "queued");
  const at = Date.now(); await stop(l); const s = await stopped(l); assert.ok(Date.now() - at < 1500); assert.equal(s.cost_usd, 0);
  assert.ok(!l.calls().some((c) => c.key.startsWith("run/"))); await stop(l, "busy"); await stopped(l, "busy");
});
it("a run that never started can be stopped too", { script: {} }, async (l) => {
  await l.start("fix", "notes"); await stop(l); l.boot(); await stopped(l); assert.equal(l.calls().length, 0);
});
const ranChecks = (l: Lab) => readLines(path.join(l.dir, "checks.jsonl")).map((x) => x.at as string);
const withReview = (d: Definition) => { d.stages.build!.gates.push({ id: "review", check: "review", run: null, level: "overridable", wait_minutes: 1, watch: false, role: "builder" }); };
it("a check that runs may finish, and the next one does not begin", { script: { plan: one, slow_check: { at: "tests/app", ms: 500 } } }, async (l) => {
  await l.start("fix", "notes", "", withReview); l.boot(); await seen(l, began("build", "gates")); while (!ranChecks(l).includes("tests/app")) await sleep(10); await stop(l); await stopped(l);
  const end = (await l.store.events("run")).find((e) => e.type === "gates.finished" && e.data.stage === "build")!; assert.equal(end.data.stopped, true); assert.ok((end.data.results as any[]).some((r) => r.id === "tests" && r.outcome === "pass")); assert.ok(!ranChecks(l).includes("review/app")); assert.equal(l.world().length, 0);
});
it("a reviewer that works is ended like any agent, and its cost is counted once", { script: { plan: one, slow_check: { at: "review/app", ms: 8000 } }, crashes: "^stop seen" }, async (l) => {
  await l.start("fix", "notes", "", withReview); l.boot(); while (!ranChecks(l).includes("review/app")) await sleep(10); await stop(l); const s = await stopped(l); assert.ok(l.starts() >= 2);
  const end = (await l.store.events("run")).find((e) => e.type === "gates.finished" && e.data.stage === "build")!, r = (end.data.results as any[]).find((x) => x.id === "review"); assert.ok([0.2, 0.25].includes(s.cost_usd), `${s.cost_usd}`); if (r) assert.deepEqual([r.outcome, r.level], ["fail", "warn"]);
});
it("an effect that has not begun is not applied, and the page says what was", { script: { plan: one } }, async (l) => {
  await l.start("fix", "notes"); l.boot(); const s = await l.drive(() => null, { until: (x) => x.state === "waiting" }), w = s.waiting[0]!;
  // A person approves, and stops the run before the engine has seen either.
  await l.stop(); await l.store.addDecision("run", w.topic, w.workflow, { id: "yes", decision: "approve", artifact: w.artifact, by: "enrike", note: "" }); await stop(l); l.boot(); const end = await stopped(l); assert.equal(l.world().length, 0); assert.equal(end.detail, "enrike stopped the run.");
});
it("what landed just before a kill is written down first, and only then the run stops", { script: { plan: one }, crashes: "^effect after .*merge" }, async (l) => {
  await l.start("fix", "notes"); l.boot(); const s = await l.drive(() => null, { until: (x) => x.state === "waiting" }), w = s.waiting[0]!;
  await l.store.addDecision("run", w.topic, w.workflow, { id: "yes", decision: "approve", artifact: w.artifact, by: "enrike", note: "" }); while (!l.world().length) await sleep(2); await stop(l);
  const end = await stopped(l); assert.deepEqual(l.world().map((x) => x.effect), ["merge"]); assert.match(end.detail, /the change is merged/); assert.equal((await page(l)).merged, true);
});
it("two components side by side are both ended, and a merge before the stop stays and is named", { script: { slow_ms: 300 } }, async (l) => {
  await l.start("feature", "shop"); l.boot();
  await l.drive(yes, { until: () => l.world().length > 0 }); await stop(l); const s = await stopped(l, "run", 30_000), world = l.world();
  assert.ok(world.length >= 1); assert.match(s.detail, /Stopping does not undo what was done before: .*the change is merged/); await sleep(300); assert.equal(l.world().length, world.length, "nothing more is done outside");
  const applied = (await l.store.events("run")).filter((e) => e.type === "effect.applied"); assert.equal(applied.length, world.length, "the log knows everything that was done");
});
it("killed while it stops, the engine ends the run just the same", { script: { plan: one, slow_ms: 400 }, crashes: "^(stop |work released|agent (before|after|recorded) build)" }, async (l) => {
  await l.start("fix", "notes"); l.boot(); await seen(l, (e) => e.type === "agent.started" && e.data.stage === "build"); await stop(l); const s = await stopped(l, "run", 60_000); assert.ok(l.starts() >= 3);
  assert.ok([0.15, 0.2].includes(s.cost_usd), `${s.cost_usd}`); assert.equal((await l.store.events("run")).filter((e) => e.type === "agent.finished" && e.key.startsWith("build")).length, 1);
});
it("killed right after it cancelled queued work, it does not start it again", { script: { plan: one, slow_ms: 1200 }, crashes: "^stop (seen|cancelled)" }, async (l) => {
  await l.store.setLimits({ repair_rounds: 2, max_cost_usd: 25, context_chars: 1000, max_sandboxes: 1 });
  await l.start("fix", "notes", "", () => {}, "busy"); l.boot(); await seen(l, began("plan"), "busy"); await l.start("fix", "notes"); await seen(l, (e) => e.type === "work.queued"); await sleep(100);
  await stop(l); await stopped(l, "run", 60_000); assert.ok(!l.calls().some((c) => c.key.startsWith("run/"))); assert.ok(l.starts() >= 3); await stop(l, "busy"); await stopped(l, "busy", 60_000);
});
it("a broken factory does not keep a run from stopping", { script: { plan: one, breakdowns: [{ at: "build/app", times: 99, how: "unpaid" }] }, faultMs: 60_000 }, async (l) => {
  await l.start("fix", "notes"); l.boot(); await seen(l, (e) => e.type === "agent.waiting"); await stop(l); await stopped(l);
});
it("the answer \"stop\" to a question about a broken factory ends what is still open", { script: { plan: one, breakdowns: [{ at: "build/app", times: 99, how: "lost" }] }, faultMs: 0 }, async (l) => {
  await l.start("fix", "notes"); l.boot(); const s = await l.drive((w) => (w.why === "fault" ? { decision: "stop" } : yes())); assert.equal(s.state, "stopped"); assert.match(s.detail, /^enrike stopped the run/);
  assert.equal(l.calls().filter((c) => c.input.stage === "build").length, 4, "the runner was asked once more, to close it");
});
