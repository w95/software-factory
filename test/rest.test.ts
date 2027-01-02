// The second round of a review, for the files that the first one left unread.
import "./tidy.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { AgentError, AskPerson, Fault, STOPPED, type AgentInput, type Body, type Definition, type GateResult } from "../src/engine/types.ts";
import { writePrompt } from "../src/runner/prompt.ts";
import { runOf } from "../src/web/live.ts";
import { viewOf } from "../src/web/view.ts";
import { ADMIN, lab, sleep, yes } from "./lab.ts";
import { Outside, type Doing } from "./lost-lab.ts";
import { bench, found, part } from "./review-lab.ts";

const A = part("src/a.py", "one"), B = part("src/b.py", "two"), C = part("src/c.py", "three"), LOGIN = part("src/login.py", "in"), DOC = part("README.md", "text"), ALL = A + B + C;
const MONEY = "the budget of $1 for one attempt is used up", TIME = "the agent did not finish in 1 minutes", on = { rest: true };
/** The first reviewer reads only src/a.py and is cut off. The second one answers as given. */
const cutOff = (b: ReturnType<typeof bench>, second: (i: AgentInput) => Body = (i) => ({ findings: [], finished: true, read: [...i.review!.reading.deep, ...i.review!.reading.normal], cut: "" }), first: Body = {}) => { b.x.answer = (i) => (i.key.endsWith("/rest") ? second(i) : { findings: [], finished: false, read: ["src/a.py"], cut: MONEY, ...first } as Body); return b; };
const proving = (b: ReturnType<typeof bench>) => { b.x.code = (t) => (t.startsWith("proof") ? { code: 1, output: "FAILED t::x" } : { code: 0, output: "1 passed" }); return b; };
const opinion = (title: string, more: object = {}) => ({ title, file: "src/a.py", line: 1, why: "Slow", kind: "other", ...more });

test("a second reviewer reads only what the first one left, and together they pass", async () => {
  for (const cut of [MONEY, TIME]) {
    const b = cutOff(bench(), undefined, { cut, findings: [opinion("Odd name")] }), r = await b.at(1, ALL + LOGIN + DOC, on);
    assert.deepEqual([r.pass, r.warn, r.cost_usd, r.cost_unknown], [true, undefined, 0.4, undefined], r.detail); assert.match(r.detail!, /^Read by m in two rounds\. One remark, nothing proven/); assert.deepEqual(r.remarks!.map((m) => m.title), ["Odd name"]);
    const [one, two] = b.asked; assert.equal(b.asked.length, 2); assert.equal(two!.key, `${one!.key}/rest`); assert.deepEqual([two!.role, two!.settings, two!.review!.patch, two!.review!.base], [one!.role, one!.settings, one!.review!.patch, one!.review!.base]);
    assert.deepEqual(b.list(), { deep: ["src/login.py"], normal: ["src/b.py", "src/c.py"], light: ["README.md"], none: [], known: ["src/a.py"] });
    const again = await b.at(1, ALL + LOGIN + DOC, on); assert.deepEqual(again, r, "after a crash the same answer"); assert.equal(b.asked.length, 2);
    const later = await b.at(2, ALL + LOGIN + DOC, on); assert.deepEqual([later.pass, later.cost_usd], [true, 0], "a whole review counts for the same change"); assert.equal(b.asked.length, 2);
  }
});
test("the second reviewer is told titles and places of the first round and nothing else of it, and the words for any other reviewer stay the same", async () => {
  const b = cutOff(bench(), undefined, { findings: [opinion("Odd name", { why: "A SECRET reason" })] }); await b.at(1, ALL, on);
  const [one, two] = b.asked.map((i) => writePrompt(i)) as [string, string]; assert.match(two, /# The first round\n\nAnother reviewer began this review and was cut off[^]*> Odd name \(src\/a\.py:1\)\n[^]*# Your limits/); assert.doesNotMatch(two, /SECRET/);
  assert.match(two, /Read the whole change of these:\n- src\/b\.py\n- src\/c\.py\n/); assert.doesNotMatch(one, /first round/i);
  const none = cutOff(bench()); await none.at(1, ALL, on); assert.match(writePrompt(none.asked[1]!), /was cut off\. You read what it did not read\.\n\n# Your limits/);
});
test("with files left after two rounds it is not finished, and there is no third", async () => {
  const b = cutOff(bench(), () => ({ findings: [], finished: false, read: ["src/b.py"], cut: MONEY })), r = await b.at(1, ALL, on);
  assert.deepEqual([r.pass, r.warn, r.cost_usd], [false, true, 0.4]); assert.match(r.detail!, /^The independent review is not finished: the reviewer used up its own budget of \$1\. By its own word it read 2 of 3 changed files[^.]*: src\/a\.py, src\/b\.py\. Not read: src\/c\.py\. Two rounds ran, and there is no third\. So far it found nothing$/); assert.equal(b.asked.length, 2);
  // The next attempt with the same change is a review of its own, and only has to read the rest.
  cutOff(b, undefined, { read: ["src/c.py"], finished: true, cut: "" }); const next = await b.at(2, ALL, on); assert.equal(next.pass, true, next.detail); assert.equal(b.asked.length, 3); assert.deepEqual([b.list().normal, b.list().known], [["src/c.py"], ["src/a.py", "src/b.py"]]);
});
test("a second round that does not say that it was done is no finished review, even with every file read", async () => {
  const b = cutOff(bench(), () => ({ findings: [], finished: false, read: ["src/b.py", "src/c.py"], cut: "" })), r = await b.at(1, ALL, on); assert.deepEqual([r.pass, r.warn], [false, true]); assert.match(r.detail!, /Two rounds ran/);
});
test("when the first round proved a problem that stops the change, there is no second one", async () => {
  const b = proving(cutOff(bench(), undefined, { findings: [found()] })), r = await b.at(1, ALL, on); assert.deepEqual([r.pass, r.warn, r.cost_usd, b.asked.length], [false, undefined, 0.2, 1]); assert.match(r.detail!, /proved a problem/);
  // A rare one does not send the change back, so the rest is read.
  const rare = proving(cutOff(bench(), undefined, { findings: [{ ...found(), kind: "request", impact: "rare", test: { ...found().test } , quote: "Share" }] })); await rare.at(1, ALL, on); assert.equal(rare.asked.length, 2);
});
test("no second round without the option, after a stop or a fault, with nothing left, or without a usable answer", async () => {
  for (const [name, first, more, patch] of [
    ["the option is off", {}, {}, ALL], ["a person stopped it", { cut: STOPPED }, on, ALL], ["the sandbox did not answer", { cut: "the sandbox did not answer in time" }, on, ALL], ["the gateway counted nothing", { cut: "the gateway counts no cost for m, so the budget cannot be enforced" }, on, ALL],
    ["everything was read", { read: ["src/a.py", "src/b.py", "src/c.py"] }, on, ALL], ["only a text is left", {}, on, A + DOC], ["it was not cut off", { cut: "", finished: true }, on, ALL], ["nothing was saved", { read: [] }, on, ALL]] as const) {
    const b = cutOff(bench(), undefined, first as Body), r = await b.at(1, patch, more); assert.equal(b.asked.length, 1, name); assert.equal(r.pass, false, name); assert.equal(r.warn, true, name); assert.doesNotMatch(r.detail!, /second round|two rounds/i, name);
  }
  for (const e of [new AgentError("the sandbox did not answer in time", 0.3, [], "lost"), new AskPerson("no price")]) { const b = bench(); b.x.answer = (i) => { b.asked.push(i); throw e; }; await b.at(1, ALL, on); assert.ok(b.asked.every((i) => !i.key.endsWith("/rest"))); }
});
test("without room for a second round there is one, and the page says why", async () => {
  const b = cutOff(bench()), r = await b.at(1, ALL, { rest: "the monthly limit has no room for it" }); assert.deepEqual([r.pass, r.warn, r.cost_usd, b.asked.length], [false, true, 0.2, 1]); assert.match(r.detail!, /Not read: src\/b\.py, src\/c\.py\. There was no second round, because the monthly limit has no room for it\. So far/);
});
test("a repeat is there once, and it counts as proven when only the second one brought the proof", async () => {
  const weak = { ...found(), test: null }, b = proving(cutOff(bench(), (i) => ({ findings: [opinion("  odd NAME "), opinion("Odd name", { line: 9 })], finished: true, read: i.review!.reading.normal, cut: "" }), { findings: [opinion("Odd name")] })), r = await b.at(1, ALL, on);
  assert.equal(r.pass, true, r.detail); assert.equal(r.remarks!.length, 2, "the same title in another place is another one");
  const c = proving(cutOff(bench(), (i) => ({ findings: [found()], finished: true, read: i.review!.reading.normal, cut: "" }), { findings: [weak] })), s = await c.at(1, ALL, on);
  assert.deepEqual([s.pass, s.warn], [false, undefined]); assert.match(s.detail!, /proved a problem with a test/); assert.equal(s.remarks!.length, 0); assert.equal(s.cost_usd, 0.4);
});
test("a problem that the second round proved goes back, and what both read is known after the repair", async () => {
  const b = proving(cutOff(bench(), (i) => ({ findings: [{ ...found(), file: "src/b.py" }], finished: true, read: i.review!.reading.normal, cut: "" }))), r = await b.at(1, ALL, on); assert.deepEqual([r.pass, r.warn], [false, undefined]); assert.match(r.detail!, /src\/b\.py/);
  b.x.code = () => ({ code: 0, output: "1 passed" }); cutOff(b, undefined, { read: ["src/b.py"], finished: true, cut: "" }); const next = await b.at(2, A + part("src/b.py", "repaired") + C, on); assert.equal(next.pass, true, next.detail); assert.deepEqual([b.list().normal, b.list().known], [["src/b.py"], ["src/a.py", "src/c.py"]]);
});
test("a second round without a result leaves the first one as it was, with its cost", async () => {
  for (const [e, words, usd] of [[new AgentError(MONEY, 1.1), /A second round for the rest brought no result: the reviewer used up its own budget of \$1\./, 1.3], [new AskPerson("no price"), /A second round for the rest did not happen: no price\./, 0.2]] as const) {
    const b = cutOff(bench(), () => { throw e; }, { findings: [opinion("Odd name")] }), r = await b.at(1, ALL, on); assert.deepEqual([r.pass, r.warn], [false, true]); assert.ok(Math.abs(r.cost_usd! - usd) < 1e-9, `${r.cost_usd}`); assert.match(r.detail!, words); assert.match(r.detail!, /Not read: src\/b\.py, src\/c\.py/); assert.equal(r.remarks!.length, 1);
  }
  const b = cutOff(bench(), () => { throw Object.assign(new AgentError("away", 0, [], "person"), { unknown: true }); }), r = await b.at(1, ALL, on); assert.equal(r.cost_unknown, true, "a cost that nobody could read is not called zero");
});
test("a fault of the factory in the second round is tried again, and the last try ends it", async () => {
  const b = cutOff(bench(), () => { throw new Fault("no sandbox"); }); await assert.rejects(b.at(1, ALL, on), Fault); await assert.rejects(b.at(1, ALL, on), /no sandbox/);
  const end = await b.at(1, ALL, { ...on, last: true }); assert.deepEqual([end.pass, end.warn, end.cost_usd], [false, true, 0.2]); assert.match(end.detail!, /A second round for the rest did not happen: no sandbox\./); assert.equal(new Set(b.asked.map((i) => i.key)).size, 2, "one name for the second round");
});
test("a second round whose money is no longer set aside is ended", async () => {
  const b = cutOff(bench(), () => { throw new Fault("no sandbox"); }); await assert.rejects(b.at(1, ALL, on), Fault);
  let told: boolean | undefined; const c = cutOff(b, (i) => { void i.stopped!().then((s) => { told = s; }); throw new AgentError(STOPPED, 0.5, [], "stopped"); });
  const r = await c.at(1, ALL, { rest: "the monthly limit has no room for it" }); assert.equal(told, true); assert.deepEqual([r.pass, r.warn], [false, true]); assert.ok(Math.abs(r.cost_usd! - 0.7) < 1e-9); assert.match(r.detail!, /The second round was ended, because the monthly limit has no room for it\./); assert.doesNotMatch(r.detail!, /a person stopped/);
});

// The same with the real engine, which is killed, and the real runner.
const db = { skip: ADMIN ? false : "set DATABASE_URL to run this", timeout: 180_000 }, plan = { phases: [{ name: "All", changes: [{ component: "app", task: "Do it" }] }] };
type L = Awaited<ReturnType<typeof lab>>;
const withRest = (d: Definition, rest = true) => { d.roles.reviewer = { ...d.roles.builder!, budget_usd: 1, minutes: 1, tools: [] }; d.stages.build!.gates.push({ id: "review", check: "review", run: null, level: "overridable", wait_minutes: 1, watch: false, role: "reviewer", ...(rest ? { rest: true as const } : {}) }); };
/** The files that it has to read, as the prompt lists them. */
const listed = (files: Map<string, string>) => [...(files.get("/task/prompt.md")!.match(/Read the whole change of these:\n((?:- .*\n)+)/)?.[1] ?? "").matchAll(/^- (.*)$/gm)].map((m) => m[1]!);
const save = (files: Map<string, string>, body: object) => files.set("/task/out/result.json", JSON.stringify(body));
/** The first reviewer uses up its dollar after one file, the second one reads the rest for 30 cents. */
const two: Doing = ({ files, attempt, pay, end }) => { const all = listed(files); if (attempt === 1) { save(files, { findings: [], finished: false, read: all.slice(0, 1) }); pay(1); } else { save(files, { findings: [], finished: true, read: all }); pay(0.3); end("0 5"); } };
const it = (name: string, doing: Doing, setup: { crashes?: string; faultMs?: number }, fn: (l: L, world: Outside) => Promise<void>) => test(name, db, async () => {
  const world = new Outside(doing), l = await lab({ worker: "rest-worker.ts", world: await world.open(), script: { plan, patch: ALL } as object, ...setup }); try { await fn(l, world); } finally { await l.close(); world.close(); }
});
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`);
const until = async (what: () => unknown | Promise<unknown>) => { for (let n = 0; n < 4000; n++) { if (await what()) return; await sleep(5); } throw new Error(`never: ${what}`); };
const reviews = async (l: L) => (await l.store.events("run")).filter((e) => e.type === "gate.result" && e.data.id === "review").map((e) => e.data as unknown as GateResult);
const begun = async (l: L) => (await l.store.events("run")).filter((e) => e.type === "work.started" && /^build.*:gates:begun$/.test(e.key));
/** Nothing of a reviewer is left: no sandbox, no key that works, no money set aside. */
const nothingOpen = async (l: L, world: Outside) => { assert.equal(world.boxes.size, 0); assert.deepEqual([...world.revoked].sort(), world.attempts().sort()); assert.equal((await l.store.pool.query("SELECT 1 FROM factory.work")).rowCount, 0); };

for (const [name, crashes] of [["inside and after the first round", "run/review/app/[0-9a-f]+/1$|^review read|^rest begun"], ["inside and after the second round", "/rest$|^rest |^gates after build"]] as const)
  it(`killed at every point ${name}: each round is paid once, and the page shows one review with its whole cost`, two, { crashes }, async (l, world) => {
    await l.start("fix", "notes", "", withRest); l.boot(); const s = await l.drive(yes, { ms: 120_000 }); assert.equal(s.state, "finished", s.detail);
    const points = readFileSync(path.join(l.dir, "crashes.txt"), "utf8").trim().split("\n"); assert.ok(points.length >= 7, points.join("\n")); assert.equal(l.starts(), points.length + 1);
    assert.equal(world.attempts().length, 2); assert.deepEqual([...world.spent.values()], [1, 0.3], "paid once"); await nothingOpen(l, world);
    const [r, ...more] = await reviews(l); assert.equal(more.length, 0); assert.equal(r!.outcome, "pass", r!.detail); near(r!.cost_usd!, 1.3); assert.match(r!.detail, /in two rounds/); near((await l.store.spent("run")).usd, 1.5);
    const row = (await l.store.run("run"))!, d = await l.store.definition(row.definition), events = await l.store.events("run"), p = runOf({ row, d, events, v: viewOf(row, d, events) }, false); near(p.paid!, 1.5); assert.equal(p.open, undefined);
  });
it("stopped in the second round: it is ended, both are counted, and nothing stays open", ({ files, attempt, pay }) => { save(files, { findings: [], finished: false, read: listed(files).slice(0, 1) }); pay(attempt === 1 ? 1 : 0.3); }, {}, async (l, world) => {
  await l.start("fix", "notes", "", withRest); l.boot(); const end = l.drive(yes); await until(() => world.spent.size === 2); await l.store.askStop("run", "enrike"); const s = await end; assert.equal(s.state, "stopped"); near((await l.store.spent("run")).usd, 1.5);
  const [r] = await reviews(l); assert.equal(r!.outcome, "fail"); assert.match(r!.detail, /a person stopped the run/); near(r!.cost_usd!, 1.3); await nothingOpen(l, world); assert.equal(world.attempts().length, 2);
});
it("killed and then stopped in the second round: the next engine closes it", ({ files, attempt, pay }) => { save(files, { findings: [], finished: false, read: listed(files).slice(0, 1) }); pay(attempt === 1 ? 1 : 0.3); }, {}, async (l, world) => {
  await l.start("fix", "notes", "", withRest); l.boot(); const end = l.drive(yes); await until(() => world.spent.size === 2); l.stayDown(true); l.kill(); await l.store.askStop("run", "enrike"); await until(() => !l.runs()); l.stayDown(false); l.boot();
  assert.equal((await end).state, "stopped"); near((await l.store.spent("run")).usd, 1.5); await nothingOpen(l, world); assert.equal(world.attempts().length, 2);
});
it("the second sandbox cannot be found again for too long: the review ends with the cost of both", ({ files, attempt, pay }) => { save(files, { findings: [], finished: false, read: listed(files).slice(0, 1) }); pay(attempt === 1 ? 1 : 0.3); }, { faultMs: 0 }, async (l, world) => {
  await l.start("fix", "notes", "", withRest); l.boot(); const end = l.drive(yes); await until(() => world.spent.size === 2); world.away.sandboxes = true; world.lose(); assert.equal((await end).state, "finished");
  const [r] = await reviews(l); assert.equal(r!.level, "warn"); near(r!.cost_usd!, 1.3); assert.match(r!.detail, /Not read: src\/b\.py, src\/c\.py/); assert.equal(world.attempts().length, 2); near((await l.store.spent("run")).usd, 1.5);
});

it("a run of a definition from before, killed in an unfinished review, goes on as it was", two, { crashes: "^review read" }, async (l, world) => {
  await l.start("fix", "notes", "", (d) => withRest(d, false)); l.boot(); assert.equal((await l.drive(yes)).state, "finished"); assert.equal(l.starts(), 2); assert.equal(world.attempts().length, 1);
  const [r] = await reviews(l); assert.equal(r!.level, "warn"); near(r!.cost_usd!, 1); assert.doesNotMatch(r!.detail, /second round/); await nothingOpen(l, world);
});

// What is set aside, and when there is no room.
const limits = (l: L, x: object) => l.store.setLimits({ repair_rounds: 2, max_cost_usd: 25, context_chars: 1000, ...x });
/** What was set aside while the first reviewer worked. */
const held = async (l: L, world: Outside) => { await until(() => world.spent.size); return (await l.store.usage()).held; };
const slow: Doing = (a) => { a.pay(0.1); setTimeout(() => { two({ ...a, pay: (usd) => a.pay(a.attempt === 1 ? usd - 0.1 : usd - 0.1) }); }, 400); };
it("both rounds are set aside before the review begins, and without the option only one", slow, {}, async (l, world) => {
  await l.start("fix", "notes", "", withRest); l.boot(); const end = l.drive(yes); assert.equal(await held(l, world), 2); assert.equal((await end).state, "finished"); assert.equal(world.attempts().length, 2); assert.equal((await begun(l))[0]!.data.alone, undefined);
});
it("a gate without the option holds one budget and has one round", slow, {}, async (l, world) => {
  await l.start("fix", "notes", "", (d) => withRest(d, false)); l.boot(); const end = l.drive(yes); assert.equal(await held(l, world), 1); assert.equal((await end).state, "finished"); assert.equal(world.attempts().length, 1); const [r] = await reviews(l); assert.equal(r!.level, "warn"); assert.doesNotMatch(r!.detail, /round/);
});
it("a month with room for one round only: one round, no question, nothing waits", slow, {}, async (l, world) => {
  await limits(l, { max_month_usd: 1.5 }); await l.start("fix", "notes", "", (d) => { withRest(d); for (const r of ["planner", "builder"]) d.roles[r]!.budget_usd = 0.2; }); l.boot(); const asks: string[] = [], end = l.drive((w) => { asks.push(w.why); return yes(); }); assert.equal(await held(l, world), 1);
  const s = await end; assert.equal(s.state, "finished", s.detail); assert.ok(!asks.includes("month"), asks.join()); assert.equal(world.attempts().length, 1); assert.match((await reviews(l))[0]!.detail, /There was no second round, because the monthly limit has no room for it\./); assert.equal((await l.store.events("run")).filter((e) => e.type === "work.unpaid").length, 0);
});
it("a run that would reach its limit with the first round has one round, also after a kill", two, { crashes: "^work reserved build.*gates|^review read" }, async (l, world) => {
  await l.start("fix", "notes", "", (d) => { withRest(d); d.limits.max_cost_usd = 1.1; }); l.boot(); const s = await l.drive((w) => (w.why === "budget" ? { decision: "continue" } : yes())); assert.equal(s.state, "finished", s.detail); assert.ok(l.starts() >= 3); assert.equal(world.attempts().length, 1);
  assert.match((await reviews(l))[0]!.detail, /There was no second round, because this run would reach its limit of \$1\.1 with the first\./); assert.match(String((await begun(l))[0]!.data.alone), /reach its limit/); await nothingOpen(l, world);
});
it("the calls of the first round do not take the second one away after a kill", two, { crashes: "^review read" }, async (l, world) => {
  await l.start("fix", "notes", "", (d) => { withRest(d); d.limits.max_cost_usd = 1.25; }); l.boot(); const end = l.drive((w) => (w.why === "budget" ? { decision: "continue" } : yes()));
  await until(() => world.spent.size); await l.store.saveCalls([{ id: "c1", run: "run", attempt: world.made[0]!, start: new Date().toISOString(), ok: true, usd: 1 } as never, { id: "c2", run: "run", attempt: "", start: new Date().toISOString(), ok: true, usd: 0.2 } as never]);
  assert.equal((await end).state, "finished"); assert.equal(world.attempts().length, 2); assert.match((await reviews(l))[0]!.detail, /in two rounds/);
});
