import "./tidy.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { ADMIN, lab, withDesign, yes } from "./lab.ts";
import { attemptsIn } from "../src/costs/ledger.ts";
import { runOf } from "../src/web/live.ts";
import { viewOf } from "../src/web/view.ts";
import type { Breakdown } from "../src/fake/fake.ts";

const db = { skip: ADMIN ? false : "set DATABASE_URL to run this", timeout: 120_000 };
type Lab = Awaited<ReturnType<typeof lab>>;
const it = (name: string, setup: Parameters<typeof lab>[0], fn: (l: Lab) => Promise<void>) => test(name, db, async () => { const l = await lab({ faultMs: 0, ...setup }); try { await fn(l); } finally { await l.close(); } });
const of = (l: Lab, type: string) => l.store.events("run").then((all) => all.filter((e) => e.type === type));
const plan = { phases: [{ name: "All", changes: [{ component: "app", task: "Do it" }] }] }, script = (...breakdowns: Breakdown[]) => ({ plan, breakdowns });
const builds = (l: Lab) => l.calls().filter((c) => c.input.stage === "build"), asked = (x: { waiting: { why: string }[] }) => x.waiting.some((w) => w.why === "fault");
const overridable = (d: any) => { for (const g of d.stages.build.gates) g.level = "overridable"; };

it("without a sandbox the same attempt waits and goes on, and no repair round is used", { script: script({ at: "build/app", times: 2, how: "unpaid" }) }, async (l) => {
  await l.start("fix", "notes"); l.boot();
  const asks: string[] = []; assert.equal((await l.drive((w) => { asks.push(w.why); return yes(); })).state, "finished"); assert.deepEqual(asks, ["approval"]);
  assert.deepEqual([...new Set(builds(l).map((c) => c.input.key))], ["run/build@1#1/app/1"]); assert.equal(builds(l).length, 3);
  const waits = (await of(l, "agent.waiting")).map((e) => e.data); assert.equal(waits.length, 2); assert.ok(waits.every((w) => w.fault === true));
  assert.equal((await of(l, "work.queued")).filter((e) => e.data.stage === "build").length, 2, "one for the agent and one for its checks");
});
it("time alone does not make it a question, and neither do three tries", { script: script({ at: "build/app", times: 9, how: "unpaid" }), faultMs: 2000 }, async (l) => {
  await l.start("fix", "notes"); l.boot(); const began = Date.now();
  const s = await l.drive(yes, { until: asked }); assert.ok(Date.now() - began >= 2000 || s.state === "finished"); assert.ok(builds(l).length > 3);
});
it("after three tries a person is asked, and the answer lets the same attempt go on", { script: script({ at: "build/app", times: 4, how: "lost" }) }, async (l) => {
  await l.start("fix", "notes"); l.boot(); const s = await l.drive(yes, { until: asked }), w = s.waiting[0]!;
  assert.match(w.reason, /^This is a fault of the factory and not of the change, so no repair round was used\. The sandbox stopped answering\. 3 sandboxes were lost here\. The change may also use too much memory\.$/); assert.deepEqual(w.allowed, ["retry", "stop"]);
  assert.equal((await l.drive((x) => (x.why === "fault" ? { decision: "retry" } : yes()))).state, "finished");
  assert.deepEqual([...new Set(builds(l).map((c) => c.input.key))], ["run/build@1#1/app/1"]); assert.equal(builds(l).length, 5); assert.equal((await l.store.lessons("proposed")).length, 0);
});
it("a paid attempt that the factory lost is followed by one with the same notes", { script: { ...script({ at: "build/app", times: 1, how: "paid", after: 1 }), fail: ["build/app"] } }, async (l) => {
  await l.start("fix", "notes"); l.boot(); const s = await l.drive(yes); assert.equal(s.state, "finished");
  const [, second, third] = builds(l).map((c) => c.input); assert.match(second.feedback, /2 tests failed/); assert.equal(third.feedback, second.feedback); assert.deepEqual(third.previous, second.previous); assert.notEqual(third.key, second.key);
  assert.equal(s.cost_usd, 0.6, "the lost one was paid for: a plan, two builds and 0.30"); assert.equal((await l.store.lessons("proposed")).length, 0);
  const events = await l.store.events("run"), row = (await l.store.run("run"))!, d = await l.store.definition("run"), tries = [...attemptsIn("run", d, events).values()].filter((a) => a.component === "app");
  assert.deepEqual(tries.map((a) => [a.try, a.result, a.passed]), [[1, "finished", false], [2, "fault", false], [2, "finished", true]]);
  const r = runOf({ row, d, events, v: viewOf(row, d, events) }, false); assert.equal(r.repairs, 1); assert.ok(r.log.some((e) => e.text === "A fault of the factory stopped the agent" && e.tone === "warn"));
});
it("two lost attempts in a row go to a person, and a refused key at once", { script: script({ at: "build/app", times: 2, how: "paid" }, { at: "plan", times: 1, how: "refused" }) }, async (l) => {
  await l.start("fix", "notes"); l.boot(); let s = await l.drive(yes, { until: asked }); assert.match(s.waiting[0]!.reason, /API key was not accepted/); assert.equal(s.waiting[0]!.topic, "plan#1/1/fault");
  s = await l.drive((w) => (w.topic.startsWith("plan") ? { decision: "retry" } : yes()), { until: (x) => x.waiting.some((w) => w.topic.startsWith("build")) }); assert.equal(builds(l).length, 2); assert.match(s.waiting[0]!.reason, /did not answer in time/);
  assert.equal((await l.drive((w) => (w.why === "fault" ? { decision: "retry" } : yes()))).state, "finished"); assert.equal(builds(l).length, 3); assert.ok(builds(l).every((c) => c.input.feedback === null));
});
it("a broken check waits, and the results that are there are kept", { script: script({ at: "pipeline-files/app", times: 2, how: "unpaid" }) }, async (l) => {
  await l.start("fix", "notes"); l.boot(); assert.equal((await l.drive(yes)).state, "finished"); assert.equal(builds(l).length, 1);
  const results = (await of(l, "gate.result")).filter((e) => e.key.startsWith("build")); assert.equal(new Set(results.map((e) => e.data.id)).size, results.length); assert.ok(results.every((e) => e.data.outcome !== "error")); assert.equal((await of(l, "gate.waiting")).length, 2);
});
it("a check that stays broken goes to a person, and another look at the same version needs no builder", { script: script({ at: "tests/app", times: 3, how: "lost" }) }, async (l) => {
  await l.start("fix", "notes"); l.boot(); const s = await l.drive(yes, { until: asked }), w = s.waiting[0]!; assert.match(w.reason, /tests: could not check: The sandbox stopped answering\. 3 sandboxes were lost/); assert.deepEqual(w.allowed, ["retry", "stop"]);
  const failed = (await of(l, "gate.result")).find((e) => e.data.fault)!; assert.equal(failed.data.ask, undefined); assert.equal(failed.data.outcome, "error");
  assert.equal((await l.drive((x) => (x.why === "fault" ? { decision: "retry" } : yes()))).state, "finished"); assert.equal(builds(l).length, 1); assert.equal((await l.store.lessons("proposed")).length, 0);
  const again = (await of(l, "gates.finished")).filter((e) => e.data.stage === "build"); assert.equal(again.length, 2); assert.ok((again[1]!.data.ran as string[]).includes("tests")); assert.ok(!(again[1]!.data.ran as string[]).includes("pipeline-files"));
});
it("next to a real failure the builder hears only of that one", { script: { ...script({ at: "pipeline-files/app", times: 3, how: "unpaid" }), fail: ["build/app"] } }, async (l) => {
  await l.start("fix", "notes"); l.boot(); const s = await l.drive(yes); assert.equal(s.state, "finished"); assert.equal(builds(l).length, 2); assert.match(builds(l)[1]!.input.feedback, /2 tests failed/); assert.doesNotMatch(builds(l)[1]!.input.feedback, /sandbox|factory/);
});
it("what only a person can repair in the product file does not go to the builder", { script: script({ at: "tests/app", times: 1, how: "person" }) }, async (l) => {
  await l.start("fix", "notes", "", overridable); l.boot(); const s = await l.drive(yes, { until: asked }); assert.match(s.waiting[0]!.reason, /no such command/); assert.deepEqual(s.waiting[0]!.allowed, ["retry", "override", "stop"]); assert.equal((await of(l, "gate.waiting")).length, 0);
  assert.equal((await l.drive((w) => (w.why === "fault" ? { decision: "override" } : yes()))).state, "finished"); assert.equal(builds(l).length, 1);
  const round = (await of(l, "gates.finished")).find((e) => e.data.stage === "build")!; assert.deepEqual(await l.store.overrides("run"), [`run/${round.key.replace(/:gates$/, "")}`], "a check can recognise the round that a person accepted");
});
it("a fault survives an engine that is killed at every point", { script: { ...script({ at: "build/app", times: 2, how: "unpaid" }), fail: ["build/app"] }, crashes: "^(agent|work|gates|decision)" }, async (l) => {
  await l.start("fix", "notes"); l.boot(); const s = await l.drive(yes, { ms: 110_000 }); assert.equal(s.state, "finished"); assert.ok(l.starts() > 5);
  assert.equal((await l.store.pool.query("SELECT 1 FROM factory.work")).rowCount, 0); assert.ok(builds(l).every((c) => /\/[12]$/.test(c.input.key)), "two attempts and no more");
});
it("a screen that the factory cannot look at is no failure of the design or of the change", { script: { ...script({ at: "prototype/", times: 2, how: "lost" }, { at: "design-match/app", times: 2, how: "unpaid" }), unlike: ["build/app"] } }, async (l) => {
  await l.start("fix", "notes", "", withDesign); l.boot(); assert.equal((await l.drive(yes)).state, "finished"); assert.equal(l.calls().filter((c) => c.input.stage === "design").length, 1); assert.equal((await of(l, "gate.waiting")).length, 4);
  // What was really built unlike the design still goes to the builder, and nothing else with it.
  assert.equal(builds(l).length, 2); assert.match(builds(l)[1]!.input.feedback, /design-match: note-open was not reached/); assert.doesNotMatch(builds(l)[1]!.input.feedback, /sandbox|factory/);
});
it("a comparison with the design that stays broken goes to a person, next to a review that was put off", { script: script({ at: "design-match/app", times: 3, how: "lost" }) }, async (l) => {
  const review = { id: "review", check: "review", run: null, level: "overridable" as const, wait_minutes: 1, watch: false, role: "builder" };
  await l.start("fix", "notes", "", (d) => { withDesign(d); d.stages.build!.gates.push(review); }); l.boot(); const s = await l.drive(yes, { until: asked }); assert.match(s.waiting[0]!.reason, /design-match: could not check/); assert.equal(builds(l).length, 1);
  assert.equal((await l.drive((w) => (w.why === "fault" ? { decision: "retry" } : yes()))).state, "finished"); assert.equal(builds(l).length, 1);
  const rounds = (await of(l, "gates.finished")).filter((e) => e.data.stage === "build").map((e) => (e.data.results as any[]).filter((r) => ["design-match", "review"].includes(r.id)).map((r) => `${r.id} ${r.outcome}`)); assert.deepEqual(rounds.at(-1), ["design-match pass", "review pass"]);
});
