import "./tidy.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { ADMIN, lab, yes } from "./lab.ts";
import type { Waiting } from "../src/engine/status.ts";

const db = { skip: ADMIN ? false : "set DATABASE_URL to run this", timeout: 120_000 };
type Lab = Awaited<ReturnType<typeof lab>>;
const it = (name: string, setup: Parameters<typeof lab>[0], fn: (l: Lab) => Promise<void>) => test(name, db, async () => { const l = await lab(setup); try { await fn(l); } finally { await l.close(); } });
const why = (l: Lab, type: string) => l.store.events("run").then((all) => all.filter((e) => e.type === type));
const one = (component: string) => ({ phases: [{ name: "All", changes: [{ component, task: "Do it" }] }] });

it("one small product goes from start to release with one approval", {}, async (l) => {
  await l.start("fix", "notes"); l.boot();
  const asked: string[] = [];
  assert.equal((await l.drive((w) => { asked.push(w.topic); return yes(); })).state, "finished");
  assert.deepEqual(asked, ["check@1#1/approval"], "a small plan needs no approval, the change does");
  assert.deepEqual(l.world().map((w) => w.effect), ["merge", "deploy"]);
});
it("nothing reaches the outside world before a person approves", {}, async (l) => {
  await l.start("fix", "notes"); l.boot();
  await l.drive(() => null, { until: (s) => s.state === "waiting" });
  assert.equal(l.world().length, 0);
  assert.equal((await l.drive(() => ({ decision: "stop" }))).state, "stopped");
  assert.equal(l.world().length, 0);
});
it("an approval for another version, or from nobody, does not count", {}, async (l) => {
  await l.start("fix", "notes"); l.boot();
  const s = await l.drive(() => null, { until: (x) => x.state === "waiting" });
  const w = s.waiting[0]!;
  await l.store.addDecision("run", w.topic, w.workflow, { id: "a", decision: "approve", artifact: "0".repeat(64), by: "enrike", note: "" });
  await l.store.addDecision("run", w.topic, w.workflow, { id: "b", decision: "approve", artifact: w.artifact, by: "", note: "" });
  await l.store.addDecision("run", w.topic, w.workflow, { id: "c", decision: "override", artifact: w.artifact, by: "enrike", note: "" });
  while ((await why(l, "decision.refused")).length < 3) await new Promise((r) => setTimeout(r, 20));
  assert.equal(l.world().length, 0);
  await l.store.addDecision("run", w.topic, w.workflow, { id: "d", decision: "approve", artifact: w.artifact, by: "enrike", note: "" });
  assert.equal((await l.drive(() => null)).state, "finished");
});
it("work that keeps failing the same way stops early and goes to a person", { script: { plan: one("app"), always: ["build/app"] } }, async (l) => {
  await l.start("fix", "notes"); l.boot();
  const s = await l.drive(() => null, { until: (x) => x.state === "waiting" });
  assert.match(s.waiting[0]!.reason, /same failure happened twice/);
  assert.deepEqual(s.waiting[0]!.allowed, ["retry", "stop"], "a blocking gate cannot be overridden");
  assert.equal(l.calls().filter((c) => c.input.stage === "build").length, 2);
});
it("a check that cannot run is never a pass", { faultMs: 0 }, async (l) => {
  await l.start("fix", "notes", "", (d) => { d.stages.build!.gates = [{ id: "scan", check: "broken", run: null, level: "overridable", wait_minutes: 1, watch: false }]; }); l.boot();
  const s = await l.drive(() => null, { until: (x) => x.state === "waiting" });
  assert.match(s.waiting[0]!.reason, /fault of the factory and not of the change.*could not check: no connection/); assert.equal(l.calls().filter((c) => c.input.stage === "build").length, 1, "the agent was not asked to repair it");
  assert.equal((await l.drive((w) => ({ decision: w.why === "fault" ? "override" : "approve" }))).state, "finished");
});
it("a check nobody wrote blocks the work", {}, async (l) => {
  await l.start("fix", "notes", "", (d) => { d.stages.build!.gates = [{ id: "typo", check: "tset", run: null, level: "block", wait_minutes: 1, watch: false }]; }); l.boot();
  assert.match((await l.drive(() => null, { until: (x) => x.state === "waiting" })).waiting[0]!.reason, /no check named "tset"/);
});
it("an unsafe order is refused, whatever the factory folder says", { script: { plan: { phases: [{ name: "All at once", changes: [{ component: "payments", task: "Replace", contracts: { "payments-api": "breaking" } }, { component: "orders", task: "Follow", adopts: ["payments-api"] }] }] } as any } }, async (l) => {
  await l.start("fix", "shop"); l.boot();
  assert.match((await l.drive(() => null, { until: (x) => x.state === "waiting" })).waiting[0]!.reason, /add the new form in an earlier phase/);
  assert.equal(l.calls().some((c) => c.input.stage === "build"), false);
});
it("only the service that breaks the product is built again", { script: { breaks: ["orders"] } }, async (l) => {
  await l.start("fix", "shop"); l.boot();
  assert.equal((await l.drive(yes)).state, "finished");
  const built = l.calls().filter((c) => c.input.stage === "build").map((c) => c.input.component);
  assert.equal(built.length, 6); assert.equal(built.at(-1), "orders");
  assert.ok(built.indexOf("payments") < built.indexOf("orders") && built.indexOf("orders") < built.indexOf("gateway"));
});
it("the spending limit pauses the run until a person allows more", { script: { cost: 15 } }, async (l) => {
  await l.start("feature", "notes"); l.boot();
  const asked: Waiting[] = [];
  const s = await l.drive((w) => { asked.push(w); return { decision: w.why === "budget" ? "continue" : "approve" }; });
  assert.equal(s.state, "finished"); assert.equal(s.cost_usd, 75);
  assert.equal(asked.filter((w) => w.why === "budget").length, 2);
});
it("an effect that fails goes to a person and is not reported as done", { failing: ["deploy"] }, async (l) => {
  await l.start("fix", "notes"); l.boot();
  const s = await l.drive((w) => (w.why === "approval" ? yes() : null), { until: (x) => x.waiting[0]?.why === "effect failed" });
  assert.match(s.waiting[0]!.reason, /permission denied/);
  assert.equal((await l.drive(() => ({ decision: "stop" }))).state, "stopped");
  assert.deepEqual(l.world().map((w) => w.effect), ["merge"]);
});
it("agents get only knowledge that is relevant, current and supported, and the log says which", {}, async (l) => {
  await l.start("fix", "shop", "", (d) => {
    const n = d.knowledge.find((k) => k.id === "shop/retry-payments")!;
    d.knowledge.push({ ...n, id: "shop/old", review_by: "2026-01-01" }, { ...n, id: "shop/stale", sources: [{ path: "gone.ts" }] }, { ...n, id: "shop/long", kind: "fact", text: "x".repeat(30_000) });
  }); l.boot();
  await l.drive(yes);
  const build = Object.fromEntries(l.calls().filter((c) => c.input.stage === "build").map((c) => [c.input.component, c.input.context]));
  assert.deepEqual(build.catalog.notes, []);
  assert.deepEqual(build.payments.notes.map((n: any) => n.id), ["shop/money-in-cents"]);
  assert.deepEqual(build.orders.notes.map((n: any) => n.id), ["shop/money-in-cents", "shop/retry-payments"]);
  const logged = (await why(l, "agent.started")).find((e) => e.data.component === "orders")!.data.knowledge as any;
  assert.equal(logged.hash, build.orders.hash);
  assert.deepEqual(Object.fromEntries(logged.left_out.map((x: any) => [x.id, x.reason])), { "shop/old": "past its review date", "shop/stale": "its source changed", "shop/long": "no room" });
});
it("a repeated failure and a person's comment become proposed lessons, never knowledge by themselves", { script: { plan: one("app"), fail: ["build/app"] } }, async (l) => {
  await l.start("fix", "notes"); await l.start("fix", "notes", "", undefined, "second"); l.boot();
  await l.drive((w) => (w.topic === "check@1#1/approval" ? { decision: "changes", note: "Keep names short" } : yes()));
  await l.drive(yes, { run: "second" });
  const lessons = (await l.store.lessons("proposed")).map((x) => x.text);
  assert.ok(lessons.includes("Keep names short")); assert.ok(lessons.some((x) => /"tests" keeps failing in app/.test(x)));
  assert.ok(l.calls().every((c) => !JSON.stringify(c.input.context).includes("Keep names short")));
});
it("a run keeps the factory version it started with", {}, async (l) => {
  await l.start("fix", "notes", "", (d) => { d.roles.builder!.text = "old instructions"; }); l.boot();
  await l.drive(() => null, { until: (s) => s.state === "waiting" });
  await l.start("fix", "notes", "", (d) => { d.roles.builder!.text = "new instructions"; }, "second");
  await l.drive(yes, { run: "second" }); l.kill();
  await l.drive((w) => (w.topic === "check@1#1/approval" ? { decision: "changes", note: "Again" } : yes()));
  const used = (run: string) => new Set(l.calls().filter((c) => c.input.run === run && c.input.stage === "build").map((c) => c.input.settings.text));
  assert.deepEqual([...used("run")], ["old instructions"]); assert.deepEqual([...used("second")], ["new instructions"]);
});
it("stopping the engine properly does not end its runs", { script: { slow_ms: 300 } }, async (l) => {
  await l.start("fix", "shop"); l.boot();
  await l.drive(yes, { until: () => l.calls().length >= 2 });
  await l.stop();
  assert.equal((await why(l, "run.ended")).length, 0);
  l.boot();
  assert.equal((await l.drive(yes)).state, "finished");
});
it("only one engine can run on a database", {}, async (l) => {
  await l.start("fix", "notes"); l.boot();
  await l.drive(() => null, { until: (s) => s.state === "waiting" });
  const { serve } = await import("../src/engine/engine.ts");
  await assert.rejects(serve(l.url, { store: l.store } as any), /already running/);
});
it("the event log cannot be rewritten", {}, async (l) => {
  await l.start("fix", "notes"); await l.store.append("run", "x", "note", {});
  await assert.rejects(l.store.pool.query("UPDATE factory.events SET type = 'y'"), /cannot be changed/);
  await assert.rejects(l.store.pool.query("DELETE FROM factory.events"), /cannot be changed/);
});
