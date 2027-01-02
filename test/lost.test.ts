import "./tidy.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { statusOf } from "../src/engine/status.ts";
import { AgentError, Fault, type AgentInput, type GateInput } from "../src/engine/types.ts";
import { Home } from "../src/runner/home.ts";
import { labelOf } from "../src/runner/label.ts";
import { reviewCheck } from "../src/runner/review.ts";
import { Runner } from "../src/runner/runner.ts";
import { judged } from "../src/trials/trial.ts";
import { runOf } from "../src/web/live.ts";
import { viewOf } from "../src/web/view.ts";
import { ADMIN, lab, sleep, yes } from "./lab.ts";
import { Outside, parts, type Doing } from "./lost-lab.ts";

const near = (a: number, b: number, why = "") => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}. ${why}`);

const until = async (what: () => unknown | Promise<unknown>) => { for (let n = 0; n < 4000; n++) { if (await what()) return; await sleep(5); } throw new Error(`never: ${what}`); };

// One attempt at a time, with the real runner. The budget is 1 dollar, the time 1 minute.
function attempt(doing: Doing, review = false) {
  const world = new Outside(doing), home = new Home(mkdtempSync(path.join(tmpdir(), "factory-lost-"))); home.prepare();
  const component = { kind: "web", repository: "r", path: ".", provides: [], uses: [], image: "", ci: "none", reruns: 1, commands: {}, env: {} };
  const input = { run: "r", key: "r/build/1", stage: "build", role: "builder", output: "change", settings: { harness: "claude-code", minutes: 1, budget_usd: 1, tools: [], model: "m", text: "" }, component: "app", product: { id: "p", title: "P", components: { app: component } }, phase: { name: "All", changes: [{ component: "app", task: "Do it" }] }, feature: {}, earlier: {}, allow_hosts: [], context: { text: "", notes: [], left_out: [] }, ...(review ? { review: { base: "b", patch: "", request: "", files: [], reading: { deep: ["a"], normal: [], light: [], none: [], known: [] } } } : {}) } as unknown as AgentInput;
  const runner = new Runner({ home, ...parts(world) }), said = (p: Promise<unknown>) => p.then((r) => r, (e) => e) as Promise<any>;
  return { world, home, runner, input, /** A try of the engine. Each one begins without any memory of its own. */ work: () => said(runner.work(input)), end: (why: string, more: object = {}) => said(runner.end({ ...input, ...more }, why)) };
}
/** Spends so much in its first sandbox and then works on, until the sandbox is gone. In the second one it does what "then" says. */
const loses = (usd: number, then: Doing = ({ pay, end }) => { pay(0.2); end("0 5"); }): Doing => (a) => (a.nr === 1 ? a.pay(usd) : then(a));
async function losing(doing: Doing, review = false) { const a = attempt(doing, review), first = a.work(); await until(() => a.world.spent.size); a.world.lose(); const e = await first; assert.ok(e instanceof Fault && e.lost, String(e)); return a; }

test("a lost sandbox goes on with its remaining money from one half on, and below it the attempt ends at once", async () => {
  for (const usd of [0.39, 0.5]) { const a = await losing(loses(usd)), r = await a.work(); near(r.cost_usd, usd + 0.2, "both sandboxes, once"); assert.equal(r.body.patch, "diff --git a/a b/a\n"); assert.equal(a.world.made.length, 2); assert.equal(a.world.attempts().length, 1, "the same attempt, so the same money"); assert.equal(a.world.boxes.size, 0); }
  const b = await losing(loses(0.51)), e = await b.work(); assert.ok(e instanceof AgentError); assert.deepEqual([e.fault, e.own, e.cost_usd, e.unknown], ["lost", false, 0.51, false]); assert.equal(b.world.made.length, 1, "no second sandbox"); assert.ok(b.world.revoked.size);
  const again = await b.work(); assert.deepEqual([again.fault, again.cost_usd], ["lost", 0.51]);
});
test("an attempt that lost a sandbox and then uses up its money is a fault too, and any other is not", async () => {
  for (const then of [({ pay, end }: Parameters<Doing>[0]) => { pay(0.7); end("1 5"); }, ({ pay }: Parameters<Doing>[0]) => pay(0.7)]) { const a = await losing(loses(0.4, then)), e = await a.work(); assert.ok(e instanceof AgentError); near(e.cost_usd, 1.1); assert.deepEqual([e.fault, e.own], ["lost", false]); assert.match(e.message, /^The sandbox was lost, and what was left of the budget of \$1 was not enough/); }
  const own = attempt(({ pay, end }) => { pay(1.1); end("1 5"); }), e = await own.work(); assert.deepEqual([e.fault, e.own], ["", true]); assert.match(e.message, /^the budget of \$1 for one attempt is used up/);
});
test("a reviewer only goes on with its rest, also when that is little, and without any it is not started again", async () => {
  const a = await losing(loses(0.9, ({ pay }) => pay(0.2)), true), e = await a.work(); near(e.cost_usd, 1.1); assert.deepEqual([e.fault, e.own], ["", true]); assert.equal(a.world.made.length, 2); assert.match(e.message, /^the budget of \$1 for one attempt is used up/, "the words that make it an unfinished review");
  const b = await losing(loses(1), true), none = await b.work(); assert.deepEqual([none.fault, none.own, none.cost_usd], ["", true, 1]); assert.equal(b.world.made.length, 1);
});
test("an agent that was ended from outside lost its sandbox, and one that used its time up did not", async () => {
  for (const exit of ["143 5", "143 59", "143", "137 5", "137 40"]) { const a = attempt(loses(0.2)), first = a.work(); await until(() => a.world.spent.size); [...a.world.boxes.values()][0]!.set("/task/exit", exit); const e = await first; assert.ok(e instanceof Fault && e.lost, exit); assert.match(e.message, /outside ended the agent/); assert.equal(a.world.boxes.size, 0); near((await a.work()).cost_usd, 0.4, exit); }
  // The last one is from a sandbox that an older version started. It does not say when it ended.
  for (const exit of ["124 60", "137 70", "137 55", "137"]) { const a = attempt(({ pay, end }) => { pay(0.2); end(exit); }), e = await a.work(); assert.ok(e instanceof AgentError, exit); assert.deepEqual([e.fault, e.own, e.cost_usd], ["", true, 0.2], exit); assert.match(e.message, /did not finish in 1 minutes/); }
});
test("the script in the sandbox writes down how its agent ended and after how many seconds", async () => {
  const a = attempt(({ end }) => end("0 1")); let script = ""; const write = a.world.answer.bind(a.world); a.world.answer = (what, label, x) => { if (what === "write" && x["/task/run.sh"]) script = x["/task/run.sh"]; return write(what, label, x); }; await a.work();
  const { spawnSync } = await import("node:child_process"), { mkdirSync, readFileSync } = await import("node:fs");
  const run = (command: string) => { const dir = mkdtempSync(path.join(tmpdir(), "factory-exit-")), task = path.join(dir, "task"); mkdirSync(task); mkdirSync(path.join(dir, "work/app"), { recursive: true }); const text = script.replaceAll("/task/", `${task}/`).replaceAll("/work/app", path.join(dir, "work/app")).replace(/^for n in .*$/m, "").replace(/(timeout -k 10 60) .*? > /, (_, t) => `${t} ${command} > `); spawnSync("sh", ["-c", text]); return readFileSync(path.join(task, "exit"), "utf8").trim(); };
  assert.match(run("sh -c 'sleep 1.2; kill -TERM $$'"), /^143 [12]$/); assert.match(run("sh -c 'kill -KILL $$'"), /^137 [01]$/); assert.match(run("true"), /^0 [01]$/);
});
test("the last try ends what began, as far as anything answers, and never goes on with it", async () => {
  const a = await losing(loses(0.39)); a.world.away.gateway = true; const e = await a.end("fetch failed"); assert.deepEqual([e.fault, e.cost_usd, e.unknown, e.message], ["person", 0, true, "fetch failed"]);
  a.world.away.gateway = false; assert.equal((await a.work()).unknown, true); assert.equal(a.world.made.length, 1);
  // Only the service of the sandboxes is away: the key goes first, so the agent in there cannot ask any more when its cost is read.
  const b = attempt(({ pay }) => pay(0.39)), first = b.work(); await until(() => b.world.spent.size); b.world.away.sandboxes = true; assert.ok((await first) instanceof Fault); const f = await b.end("away"); assert.deepEqual([f.fault, f.cost_usd, f.unknown], ["person", 0.39, false]); assert.ok(b.world.revoked.size);
  // Killed in the middle of it: the next try finishes the ending, although everything answers again.
  const c = await losing(loses(0.3)); c.home.remember(labelOf(c.input.key), { start: {}, ending: "away for long" }); const g = await c.work(); assert.deepEqual([g.fault, g.cost_usd, g.message], ["person", 0.3, "away for long"]); assert.equal(c.world.made.length, 1);
  const stop = await losing(loses(0.3)); const s = await stop.end("away", { stopped: async () => true }); assert.deepEqual([s.fault, s.cost_usd], ["stopped", 0.3]);
  const fresh = attempt(() => {}); assert.equal(await fresh.end("away"), null, "it never began, so there is nothing to end");
});
test("a review whose reviewer cannot be found again counts what it cost, and never passes", async () => {
  for (const away of [false, true]) {
    const a = attempt(({ pay }) => pay(0.3), true), check = reviewCheck({ home: a.home, ...parts(a.world) } as any, a.runner);
    const gate = (last: boolean) => check({ key: "r/build/1/review", failed: [], component: "app", product: { ...a.input.product }, artifact: { body: { base: "b", patch: "" } }, feature: {}, earlier: {}, task: "", allow_hosts: [], reviewer: { id: "reviewer", settings: a.input.settings }, ...(last ? { last } : {}) } as unknown as GateInput);
    const first = gate(false).then(() => null, (e) => e); await until(() => a.world.spent.size); a.world.lose(); a.world.away.sandboxes = true; assert.ok((await first) instanceof Fault); a.world.away.gateway = away;
    const r = await gate(true); assert.deepEqual([r.pass, r.warn, r.cost_usd, r.cost_unknown], [false, true, away ? 0 : 0.3, away ? true : undefined]); assert.match(r.detail!, /^The independent review /);
  }
});

// The same with the real engine.
const db = { skip: ADMIN ? false : "set DATABASE_URL to run this", timeout: 120_000 };
type L = Awaited<ReturnType<typeof lab>>;
const plan = { phases: [{ name: "All", changes: [{ component: "app", task: "Do it" }] }] };
const it = (name: string, doing: Doing, faultMs: number, fn: (l: L, world: Outside) => Promise<void>) => test(name, db, async () => {
  const world = new Outside(doing), l = await lab({ worker: "lost-worker.ts", world: await world.open(), faultMs, script: { plan } }); try { await l.start("fix", "notes"); l.boot(); await fn(l, world); } finally { await l.close(); world.close(); }
});
const events = (l: L, type: string) => l.store.events("run").then((all) => all.filter((e) => e.type === type));
const built = async (l: L) => (await events(l, "agent.finished")).filter((e) => e.data.stage === "build"), waits = async (l: L) => (await events(l, "agent.waiting")).length;
const page = async (l: L, run = "run") => { const row = (await l.store.run(run))!, d = await l.store.definition(row.definition), all = await l.store.events(run); return runOf({ row, d, events: all, v: viewOf(row, d, all, await l.store.counted(run)) }, false); };
let nr = 0; const call = (run: string, usd: number, more: object = {}) => ({ id: `c${++nr}`, run, attempt: "", start: new Date().toISOString(), ok: true, usd, ...more });


it("engine, gateway and sandbox go together and come back one by one: one attempt, its whole cost once, and nobody is asked", ({ nr, pay, end }) => { if (nr === 1) pay(0.39); else { pay(0.4); end("0 5"); } }, 60_000, async (l, world) => {
  const asks: string[] = [], done = l.drive((w) => { asks.push(w.why); return yes(); }); await until(() => world.spent.size);
  world.away = { gateway: true, sandboxes: true }; world.lose(); l.kill();
  await until(async () => (await waits(l)) >= 2); assert.match(String((await events(l, "agent.waiting"))[0]!.data.detail), /fetch failed/); assert.equal((await built(l)).length, 0, "a question that did not get through ends nothing");
  world.away.sandboxes = false; let seen = await waits(l); await until(async () => (await waits(l)) >= seen + 2); assert.equal(world.made.length, 1, "without a count nobody knows how much is left");
  world.away = { gateway: false, sandboxes: true }; seen = await waits(l); await until(async () => (await waits(l)) >= seen + 2); world.away.sandboxes = false;
  assert.equal((await done).state, "finished"); assert.deepEqual(asks, ["approval"]); assert.equal(world.attempts().length, 1); assert.equal(world.made.length, 2); assert.equal(world.boxes.size, 0);
  const all = await built(l); assert.equal(all.length, 1); near(all[0]!.data.cost_usd as number, 0.79); assert.equal((await page(l)).repairs, undefined);
});
it("away for longer than the limit: the attempt is ended and its cost is not called zero, and a new one starts with the same notes", ({ attempt, pay, end }) => { pay(0.39); if (attempt === 2) end("0 5"); }, 0, async (l, world) => {
  const first = l.drive(yes, { until: (s) => s.waiting.some((w) => w.why === "fault") }); await until(() => world.spent.size); world.away = { gateway: true, sandboxes: true }; world.lose(); l.kill();
  const s = await first, lost = (await built(l))[0]!, label = world.made[0]!; assert.match(s.waiting[0]!.reason, /^This is a fault of the factory and not of the change, so no repair round was used\. .*fetch failed/); assert.equal(s.waiting[0]!.topic, "build@1#1/app/1/fault");
  assert.deepEqual([lost.data.fault, lost.data.cost_usd, lost.data.cost_unknown], [true, 0, true]); assert.ok(lost.seq < (await events(l, "waiting"))[0]!.seq, "first the end, then the question");
  let p = await page(l); assert.deepEqual(p.open, ["build"]); assert.ok(p.log.some((e) => /Its cost is not known yet\./.test(e.detail ?? "") && e.cost === undefined)); assert.equal(s.cost_open, true);
  world.away = { gateway: false, sandboxes: false }; assert.equal((await l.drive((w) => (w.why === "fault" ? { decision: "retry" } : yes()))).state, "finished");
  const all = await built(l); assert.deepEqual(all.map((e) => e.key), ["build@1#1/app/1:agent", "build@1#1/app/2:agent"]); near(all[1]!.data.cost_usd as number, 0.39); assert.equal((await page(l)).repairs, undefined);
  // The engine reads the calls of the lost attempt later. From then on the page knows its cost.
  await l.store.saveCosts([]); await l.store.setCallsRead(new Date()); const plan = 0.1;
  await l.store.saveCalls([call("run", 0.39, { attempt: label }), call("run", 0.39, { attempt: world.made[1]! }), call("run", plan)]); p = await page(l); assert.equal(p.open, undefined); near(p.paid!, 0.88); near(p.costs.build!, 0.78);
  near((await l.store.spent("run")).usd, 0.88, "the limit sees the same"); near((await l.store.usage()).spent, 0.88);
});
it("away for longer than the limit, and then the person stops the run: nothing stays open", ({ pay }) => pay(0.39), 0, async (l, world) => {
  const first = l.drive(yes, { until: (s) => s.waiting.some((w) => w.why === "fault") }); await until(() => world.spent.size); world.away.sandboxes = true; await first;
  const all = await built(l); near(all[0]!.data.cost_usd as number, 0.39, "the gateway could say it"); assert.equal(all[0]!.data.cost_unknown, undefined); assert.equal(world.revoked.size, 1); world.away.sandboxes = false;
  assert.equal((await l.drive((w) => (w.why === "fault" ? { decision: "stop" } : yes()))).state, "stopped"); assert.equal(world.made.length, 1); assert.equal((await built(l)).length, 1); assert.equal((await l.store.pool.query("SELECT 1 FROM factory.work")).rowCount, 0);
});
it("the gateway is away when the agent is done: the work is kept, and its cost is read later", ({ pay, end }) => { pay(0.5); end("0 5"); }, 60_000, async (l, world) => {
  // The world is asked by nobody else, so the moment after the last look is exact.
  const answer = world.answer.bind(world); world.answer = (what, label, x) => { if (what === "read" && x === "/task/exit" && !world.revoked.size) { world.away.gateway = true; setTimeout(() => { world.away.gateway = false; world.answer = answer; }, 400); } return answer(what, label, x); };
  assert.equal((await l.drive(yes)).state, "finished"); const all = await built(l); assert.equal(all.length, 1); near(all[0]!.data.cost_usd as number, 0.5); assert.equal(world.made.length, 1); assert.ok((await waits(l)) > 0);
});
it("two lost attempts in a row go to a person, each paid for, and each new one has a full budget", ({ attempt, pay, end }) => { if (attempt < 3) pay(1.6); else { pay(2.9); end("0 5"); } }, 60_000, async (l, world) => {
  const done = l.drive(yes, { until: (s) => s.waiting.some((w) => w.why === "fault") });
  for (const n of [1, 2]) { await until(() => world.spent.size === n); world.lose(); }
  const s = await done; assert.match(s.waiting[0]!.reason, /lost after more than half of the budget of \$3 was spent/); assert.equal(s.waiting[0]!.topic, "build@1#1/app/2/fault");
  assert.equal((await l.drive((w) => (w.why === "fault" ? { decision: "retry" } : yes()))).state, "finished"); const all = await built(l); assert.deepEqual(all.map((e) => [e.data.cost_usd, e.data.fault === true]), [[1.6, true], [1.6, true], [2.9, false]]); assert.equal((await page(l)).repairs, undefined);
});

// What the limits see.
const quiet = (name: string, fn: (l: L) => Promise<void>) => test(name, db, async () => { const l = await lab(); try { await fn(l); } finally { await l.close(); } });
quiet("calls that no event counts stop the run at its limit, and the page says the same number", async (l) => {
  await l.start("fix", "notes", "", (d) => { d.limits.max_cost_usd = 2; }); await l.store.saveCalls([call("run", 2.4), call("run", 9, { ok: false })]); l.boot();
  const s = await l.drive(yes, { until: (x) => x.waiting.length > 0 }); assert.equal(s.waiting[0]!.why, "budget"); assert.match(s.waiting[0]!.reason, /cost \$2\.40, its limit is \$2/); assert.equal(l.calls().length, 0); near((await page(l)).paid!, 2.4);
  assert.equal(statusOf(await l.store.events("run"), await l.store.counted("run")).cost_usd, 2.4);
});
quiet("an old log with an attempt for nothing costs what the gateway counted, run by run", async (l) => {
  for (const id of ["run", "two", "three"]) await l.start("fix", id === "three" ? "shop" : "notes", "", () => {}, id);
  const old = (run: string, n: number, cost_usd: number, fault = false) => l.store.append(run, `build@1#1/app/${n}:agent`, "agent.finished", { stage: "build", component: "app", cost_usd, evidence: [], ...(fault ? { fault, error: "fetch failed" } : { artifact: { type: "change", hash: "h", body: {} } }) });
  await l.store.append("run", "build@1#1/app/1:started", "agent.started", { stage: "build", component: "app" }); await old("run", 1, 0, true); await old("run", 2, 0.5); await old("two", 1, 1); await old("three", 1, 0.2);
  await l.store.saveCalls([call("run", 0.39, { attempt: labelOf("run/build@1#1/app/1") }), call("run", 0.5, { attempt: labelOf("run/build@1#1/app/2") }), call("two", 0.7), call("three", 0.2), call("requests", 5), call("", 7)]);
  near((await l.store.usage()).spent, 0.89 + 1 + 0.2, "the higher one of each run, and nothing that is no run"); assert.deepEqual(await l.store.spentBy(["notes", "shop"]), { notes: 1.89, shop: 0.2 });
  const p = await page(l); near(p.paid!, 0.89); near(p.costs.build!, 0.89); assert.ok(p.log.some((e) => e.cost === 0.39));
  // A call of last month belongs to the run, and not to this month.
  const d = new Date(), before = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - 1000).toISOString(); await l.store.saveCalls([call("two", 4, { start: before })]); near((await l.store.usage()).spent, 2.09); near((await l.store.spent("two")).usd, 4.7);
});
quiet("money that is set aside is not counted a second time while the work goes on", async (l) => {
  await l.start("fix", "notes"); const sum = async () => { const u = await l.store.usage(); return [u.spent, u.held]; };
  await l.store.append("run", "plan#1/1:agent", "agent.finished", { stage: "plan", cost_usd: 0.1 }); await l.store.reserve("run/build/0", "run", "notes", 3, "e"); await l.store.saveCalls([call("run", 0.1), call("run", 1.2)]); assert.deepEqual(await sum(), [0.1, 3], "its calls may be the work that goes on");
  assert.equal((await l.store.spent("run")).usd, 1.3, "the limit of the run has nothing set aside, so it sees them"); await l.store.release("run/build/0"); assert.deepEqual(await sum(), [1.3, 0]);
  // What a run that has ended left behind holds nothing and hides nothing.
  await l.store.reserve("run/build/1", "run", "notes", 3, "e"); await l.store.append("run", "run:ended", "run.ended", { result: "stopped" }); assert.deepEqual(await sum(), [1.3, 0]);
});
quiet("a trial counts its runs in the same way", async (l) => {
  for (const id of ["t1", "t2"]) await l.start("fix", "notes", "", () => {}, id);
  const db = l.store.pool, trial = { id: "trial-1", role: "builder", product: "notes", gate: "hidden-tests", tasks: [{ run: "t1", title: "T" }], rule: { times: 1, wins: 1, cheaper: 0.2 }, max_usd: 5, now: "a", new: "b", text: "" };
  await db.query("INSERT INTO factory.trials (id, body) VALUES ('trial-1', $1)", [JSON.stringify(trial)]); for (const [run, arm] of [["t1", "now"], ["t2", "new"]]) await db.query("INSERT INTO factory.trial_runs (run, trial, task, arm, nr) VALUES ($1, 'trial-1', 't1', $2, 1)", [run, arm]);
  await l.store.append("t1", "a:agent", "agent.finished", { stage: "build", cost_usd: 1 }); await l.store.append("t2", "a:agent", "agent.finished", { stage: "build", cost_usd: 0 }); await l.store.saveCalls([call("t1", 0.6), call("t2", 0.8)]);
  near((await l.store.trialSoFar("trial-1")).usd, 1.8); near((await judged(l.store))[0]!.usd, 1.8);
});
