import "./tidy.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { ADMIN, lab, sleep, yes } from "./lab.ts";
import { statusOf } from "../src/engine/status.ts";
import type { Definition, Limits } from "../src/engine/types.ts";

const db = { skip: ADMIN ? false : "set DATABASE_URL to run this", timeout: 120_000 };
type Lab = Awaited<ReturnType<typeof lab>>;
const it = (name: string, setup: Parameters<typeof lab>[0], fn: (l: Lab) => Promise<void>) => test(name, db, async () => { const l = await lab(setup); try { await fn(l); } finally { await l.close(); } });
const limit = (l: Lab, x: Partial<Limits>) => l.store.setLimits({ repair_rounds: 2, max_cost_usd: 25, context_chars: 1000, ...x });
const budget = (usd: number) => (d: Definition) => { for (const r of Object.values(d.roles)) r.budget_usd = usd; };
const types = async (l: Lab, run: string, type: string) => (await l.store.events(run)).filter((e) => e.type === type);
/** From the log: how many pieces of work were going on at the same moment, at most. */
async function most(l: Lab, runs: string[]) {
  const marks: [number, number][] = [];
  for (const run of runs) { const all = await l.store.events(run); for (const e of all) if (e.type === "work.started") { const end = all.find((x) => x.key === e.data.topic); assert.ok(end, `${run} ${e.key}`); marks.push([+e.at, 1], [+end.at, -1]); } }
  let now = 0, top = 0; for (const [, n] of marks.sort((a, b) => a[0] - b[0] || a[1] - b[1])) top = Math.max(top, (now += n));
  return top;
}

it("five requests start together, two work at once, and killing the engine changes nothing", { script: { slow_ms: 250 } }, async (l) => {
  const runs = ["r1", "r2", "r3", "r4", "r5"];
  await limit(l, { max_sandboxes: 2, max_month_usd: 100 });
  for (const id of runs) await l.start("fix", "notes", "", () => {}, id);
  l.boot(); let on = true, kills = 0;
  while (!(await types(l, "r1", "work.started")).length) await sleep(20);
  const states = await Promise.all(runs.map(async (r) => statusOf(await l.store.events(r)).state));
  assert.ok(states.includes("queued") && states.includes("working"), states.join());
  // By the work that has started, not by the clock: a fast machine may finish everything before a timer fires.
  const started = async () => (await Promise.all(runs.map((r) => types(l, r, "work.started")))).flat().length;
  const killer = (async () => { while (on && kills < 3) { if (await started() > 2 * kills) { l.kill(); kills++; } await sleep(50); } })();
  const ends = await Promise.all(runs.map((run) => l.drive(yes, { run }))); on = false; await killer;
  assert.ok(ends.every((s) => s.state === "finished")); assert.ok(kills >= 1);
  assert.equal(await most(l, runs), 2, "the limit is kept, and used");
  assert.equal(new Set(l.world().map((w) => w.key)).size, l.world().length);
  const u = await l.store.usage(); assert.equal(u.working, 0); assert.equal(u.held, 0); assert.ok(u.spent > 0);
});
it("one product cannot take every place", { script: { slow_ms: 200 } }, async (l) => {
  await limit(l, { max_sandboxes: 3, max_product_sandboxes: 1 });
  for (const id of ["a", "b"]) await l.start("fix", "notes", "", () => {}, id);
  await l.start("fix", "shop", "", () => {}, "c"); l.boot();
  await Promise.all(["a", "b", "c"].map((run) => l.drive(yes, { run })));
  assert.equal(await most(l, ["a", "b"]), 1); assert.equal(await most(l, ["c"]), 1); assert.equal(await most(l, ["a", "b", "c"]), 2);
});
it("a run that waits for a person takes no place", {}, async (l) => {
  await limit(l, { max_sandboxes: 1 });
  await l.start("fix", "notes", "", () => {}, "first"); l.boot();
  await l.drive(() => null, { run: "first", until: (s) => s.state === "waiting" });
  await l.start("fix", "notes", "", () => {}, "second");
  assert.equal((await l.drive(yes, { run: "second" })).state, "finished");
});
it("the full budget is set aside, so two attempts cannot spend the same money", { script: { slow_ms: 300 } }, async (l) => {
  await limit(l, { max_sandboxes: 3, max_month_usd: 5 });
  for (const id of ["a", "b"]) await l.start("fix", "notes", "", budget(3), id);
  l.boot(); await Promise.all(["a", "b"].map((run) => l.drive(yes, { run, ms: 100_000 })));
  assert.equal(await most(l, ["a", "b"]) <= 2, true);
  const waited = (await Promise.all(["a", "b"].map((r) => types(l, r, "work.unpaid")))).flat();
  assert.ok(waited.length >= 1); assert.ok(waited.every((e) => e.data.ask === false && /until other work is finished/.test(e.data.detail as string)));
});
it("a used-up month asks a person, and goes on by itself when the limit is raised", { script: { cost: 2 } }, async (l) => {
  await limit(l, { max_month_usd: 4 });
  await l.start("fix", "notes", "", budget(3)); l.boot();
  const s = await l.drive(() => null, { until: (x) => x.state === "waiting" });
  assert.equal(s.waiting[0]!.why, "month"); assert.match(s.waiting[0]!.reason, /limit is \$4\.00 and \$2\.00 of it is spent\. The next step may cost up to \$3\.00/); assert.deepEqual(s.waiting[0]!.allowed, ["retry", "stop"]);
  assert.equal(l.calls().length, 1); assert.deepEqual(s.outside, []);
  await limit(l, { max_month_usd: 40 });
  assert.equal((await l.drive((w) => (w.why === "month" ? null : yes()))).state, "finished");
  assert.equal((await types(l, "run", "withdrawn")).length, 1);
});
it("a used-up month can also stop a run, and one product has its own limit", { script: { cost: 2 } }, async (l) => {
  await limit(l, { max_product_month_usd: 4 });
  await l.start("fix", "notes", "", budget(3)); l.boot();
  assert.equal((await l.drive((w) => ({ decision: w.why === "month" ? "stop" : "approve" }))).state, "stopped");
  assert.match(((await types(l, "run", "waiting"))[0]!.data.reason) as string, /limit for notes is \$4\.00/);
  await l.start("fix", "shop", "", budget(1), "other");
  assert.equal((await l.drive((w) => (w.why === "month" ? null : yes()), { run: "other", until: () => l.calls().some((c) => c.input.run === "other") })).state !== "stopped", true);
});
it("the same work holds its money once, and an older engine's work holds none", {}, async (l) => {
  await limit(l, { max_month_usd: 5 }); await l.start("fix", "notes");
  assert.equal(await l.store.reserve("k", "run", "notes", 3, "old"), null); assert.equal(await l.store.reserve("k", "run", "notes", 3, "old"), null);
  assert.equal((await l.store.usage()).held, 3); assert.equal((await l.store.reserve("k2", "run", "notes", 3, "old"))!.ask, false); assert.equal((await l.store.reserve("k3", "run", "notes", 6, "old"))!.ask, true);
  const both = await Promise.all([1, 2, 3, 4].map((n) => l.store.reserve(`p${n}`, "run", "notes", 1, "old")));
  assert.equal(both.filter((x) => x === null).length, 2, "two dollars were left");
  await l.store.forget("new"); assert.equal((await l.store.usage()).held, 0);
});
