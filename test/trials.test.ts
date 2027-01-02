import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ADMIN, lab, sleep, yes } from "./lab.ts";
import { PLAN_CHECKS, readPlan } from "../src/engine/checks.ts";
import { loadDefinition } from "../src/engine/definition.ts";
import { hashOf } from "../src/engine/hash.ts";
import type { Event, Trial, TrialRow } from "../src/engine/store.ts";
import type { Artifact, Body, Definition, GateInput } from "../src/engine/types.ts";
import { WANTED } from "../src/fake/fake.ts";
import { Repos, run as sh } from "../src/runner/git.ts";
import { Home } from "../src/runner/home.ts";
import { sourceCheck } from "../src/runner/sources.ts";
import { accept, printOf, unmeasured } from "../src/trials/accepted.ts";
import { definitionOf, measurable, mostOf, notMeasurable, taskOf } from "../src/trials/tasks.ts";
import { judged, prepare } from "../src/trials/trial.ts";
import type { Cost } from "../src/runner/gateway.ts";
import { web } from "../src/web/server.ts";
import type { Live, MonthCosts } from "../ui/src/types.ts";
import { bestChance, luckOf, resultOf, ruleFor, verdictOf, type RunResult } from "../src/trials/verdict.ts";

const here = path.resolve(import.meta.dirname, ".."), db = { skip: ADMIN ? false : "set DATABASE_URL to run this", timeout: 120_000 };
const real = loadDefinition(path.join(here, "linkding")).definition;

// The rule

const trial = (tasks: number, times: number): Trial => ({ id: "t", role: "builder", product: "p", gate: "hidden-tests", tasks: Array.from({ length: tasks }, (_, n) => ({ run: `old${n}`, title: `Task ${n}` })), rule: ruleFor(times, 7), max_usd: 9, now: "a", new: "b", text: "" });
type Shown = [boolean, number];
/** Every run of a trial with what it showed: done or not, and its price. */
function shown(t: Trial, f: (arm: "now" | "new", task: number, nr: number) => Shown | null) {
  const rows: TrialRow[] = [], results = new Map<string, RunResult>();
  t.tasks.forEach((x, n) => { for (let nr = 1; nr <= t.rule.times; nr++) for (const arm of ["now", "new"] as const) { const r = f(arm, n, nr), run = `${n}-${nr}-${arm}`; if (!r) continue; rows.push({ run, trial: t.id, task: x.run, arm, nr }); results.set(run, { state: r[0] ? "done" : "not done", usd: r[1], attempts: 1, minutes: 1, why: "" }); } });
  return { rows, results, verdict: verdictOf(t, rows, results) };
}
test("a real gain over repeats is accepted, and one lucky run is not", () => {
  const good = shown(trial(4, 3), (arm) => [arm === "new", 1]).verdict;
  assert.equal(good.result, "accepted"); assert.equal(good.luck, 1 / 20 ** 4); assert.match(good.reason, /^The new version completed more runs: 12 of 12, where the role as it was completed 0\. Luck alone .* under 1%$/);
  const lucky = shown(trial(4, 3), (arm, task, nr) => [arm === "new" || !(task === 2 && nr === 1), 1]).verdict;
  assert.equal(lucky.result, "refused"); assert.equal(lucky.luck, 0.5, "the one failure falls on either side"); assert.match(lucky.reason, /12 of 12, where the role as it was completed 11\. But luck alone gives such a result with a chance of 50%.*more repeats/);
  assert.match(good.small!, /^Only 4 tasks/); assert.equal(shown(trial(10, 1), () => [true, 1]).verdict.small, null);
});
test("worse, equal, cheaper, and nothing completed", () => {
  const worse = shown(trial(5, 3), (arm, task, nr) => [arm === "now" || task > 0 || nr > 1, arm === "new" ? 0.01 : 1]).verdict; assert.equal(worse.result, "refused"); assert.match(worse.reason, /completed fewer runs: 14 of 15/);
  const same = shown(trial(5, 3), (arm) => [true, arm === "new" ? 0.91 : 1]).verdict; assert.equal(same.result, "refused"); assert.match(same.reason, /^No measured gain\. Both versions completed 15 of 15 runs, and the new one cost \$13\.65 where the old one cost \$15\.00\. It would have to cost at least 10% less$/);
  const cheap = shown(trial(5, 3), (arm) => [true, arm === "new" ? 0.9 : 1]).verdict; assert.equal(cheap.result, "accepted", cheap.reason); assert.match(cheap.reason, /cost 10% less: \$13\.50 instead of \$15\.00/);
  // One dear run on the side of now makes a big difference in the sum, and says nothing.
  const odd = shown(trial(5, 3), (arm, task, nr) => [true, arm === "now" && task === 0 && nr === 1 ? 20 : 1]).verdict; assert.equal(odd.result, "refused"); assert.match(odd.reason, /cost 56% less.*But luck alone .* 50%/);
  assert.match(shown(trial(5, 3), () => [false, 1]).verdict.reason, /^Neither version completed a single run/); assert.equal(shown(trial(5, 3), () => [true, 0]).verdict.result, "refused", "free work cannot get cheaper");
});
test("a missing repeat means not measured, and so does a run that nobody can judge", () => {
  const t = trial(4, 3), miss = shown(t, (arm, task, nr) => (arm === "now" && task === 1 && nr === 3 ? null : [arm === "new", 1])).verdict;
  assert.equal(miss.result, "not measured"); assert.match(miss.reason, /^1 of 24 runs has no result/);
  const { rows, results } = shown(t, (arm) => [arm === "new", 1]); results.set(rows[3]!.run, { ...results.get(rows[3]!.run)!, state: "unknown", why: "hidden-tests: the check broke" });
  assert.match(verdictOf(t, rows, results).reason, /the check broke$/); results.set(rows[3]!.run, { ...results.get(rows[3]!.run)!, state: "going" }); assert.equal(verdictOf(t, rows, results).result, "going");
  results.delete(rows[5]!.run); assert.equal(verdictOf(t, rows, results).result, "not measured", "even while others go on");
});
test("the same logs always give the same verdict, in any order, also when the ways are too many to look at each", () => {
  const t = trial(12, 3), f = (arm: string, task: number, nr: number): Shown => [true, (arm === "new" ? 0.8 : 1) + ((task * 7 + nr * 5) % 6) / 10], a = shown(t, f);
  assert.ok(20 ** 12 > t.rule.exact); assert.ok(a.verdict.luck! > 0 && a.verdict.luck! < 0.1, String(a.verdict.luck));
  assert.deepEqual(verdictOf({ ...t, tasks: t.tasks.toReversed() }, a.rows.toReversed(), a.results).luck, a.verdict.luck); assert.deepEqual(shown(t, f).verdict, a.verdict);
  // The draws come close to the exact answer.
  const few = [{ now: [1, 5, 9], new: [2, 9, 9] }, { now: [3, 3, 1], new: [4, 2, 3] }, { now: [0, 1, 0], new: [1, 0, 1] }], exact = luckOf(few, ruleFor(3, 1)), drawn = luckOf(few, { ...ruleFor(3, 1), exact: 0 });
  assert.ok(Math.abs(exact - drawn) < 0.01, `${exact} ${drawn}`);
  // Counted by hand: in 1 of 6 ways both good runs are new.
  assert.equal(luckOf([{ now: [0, 0], new: [1, 1] }], ruleFor(2, 1)), 1 / 6);
});
test("two equal versions are rarely accepted", () => {
  let x = 42, yes = 0; const random = () => (x = (x * 48271) % 2147483647) / 2147483647, all = 1000;
  for (let n = 0; n < all; n++) { const done = 0.5 + random() / 2; if (shown(trial(3, 3), () => [random() < done, 0.3 + random()]).verdict.result === "accepted") yes++; }
  assert.ok(yes / all < 0.12, `${yes} of ${all}`);
});
test("it can be known beforehand that a trial is too small", () => { assert.equal(bestChance(1, 3), 1 / 20); assert.equal(bestChance(1, 2), 1 / 6); assert.equal(bestChance(3, 1), 1 / 8); assert.equal(bestChance(4, 1), 1 / 16); });

// Which role and which tasks

test("the builder and the planner can be measured, and everybody else is refused with a reason", () => {
  const m = measurable(real); assert.deepEqual([...m.keys()], ["builder", "planner"]); assert.deepEqual(m.get("planner")!.stages.map((s) => s.id), ["plan", "build"]); assert.deepEqual(m.get("builder")!.stages.map((s) => s.id), ["build"]);
  assert.match(notMeasurable(real, "reviewer"), /works inside a check.*review-bench/); assert.match(notMeasurable(real, "analyst"), /cannot judge the work of "analyst"\. A trial can measure builder and planner/); assert.match(notMeasurable(real, "nobody"), /There is no role/);
  assert.match(notMeasurable(loadDefinition(path.join(here, "demo")).definition, "builder"), /no pipeline of this folder runs hidden tests/i);
});
const made = (type: string, body: Body): Artifact => ({ type, body, hash: hashOf({ type, body }) });
const planned = (packages: string[] = [], parts = 1) => made("plan", { phases: Array.from({ length: parts }, (_, n) => ({ name: `Part ${n}`, changes: [{ component: "app", task: "Share it", ...(packages.length ? { packages: packages.map((name) => ({ name, why: "It helps" })) } : {}) }] })) });
/** A plan that asks for these internet addresses. */
const asking = (...hosts: string[]) => made("plan", { phases: [{ name: "All", changes: [{ component: "app", task: "Share it", hosts: hosts.map((name) => ({ name, why: "It has the rates" })) }] }] });
const opens = (...names: string[]) => names.map((name) => ({ component: "app", name, why: "It has the rates" }));
/** The log of a run that was merged, as the engine writes it. */
function log(o: { plan?: Artifact; approved?: string; override?: boolean; base?: string | null; merged?: boolean; opens?: ReturnType<typeof opens> } = {}): [string, string, object][] {
  const wanted = made("requirements", WANTED), plan = o.plan ?? planned(), change = made("change", { version: "v1", patch: "", ...(o.base === null ? {} : { base: o.base ?? "a".repeat(40) }) }), finished = (stage: string, component: string | null, artifact: Artifact) => ({ stage, component, cost_usd: 0.2, evidence: [], artifact });
  return [["run:started", "run.started", {}], ["define#1/1:agent", "agent.finished", finished("define", null, made("requirements", { ...WANTED, title: "An older version" }))], ["define#2/1:agent", "agent.finished", finished("define", null, wanted)], ["define#2/approval:decided", "decision.made", { topic: "define#2/approval", decision: "approve", artifact: wanted.hash, by: "x" }],
    ["plan#1/1:agent", "agent.finished", finished("plan", null, plan)], ["plan#1/approval:decided", "decision.made", { topic: "plan#1/approval", decision: "approve", artifact: o.approved ?? plan.hash, by: "x", ...(o.opens ? { opens: o.opens } : {}) }], ["build@1#1/app/1:agent", "agent.finished", finished("build", "app", change)],
    ...(o.override ? [["build@1#1/app/1/blocked:decided", "decision.made", { topic: "build@1#1/app/1/blocked", decision: "override", artifact: change.hash, by: "x" }] as [string, string, object]] : []),
    ...(o.merged === false ? [] : [["m", "effect.applied", { effect: "merge", component: "app", result: { url: "https://github.com/o/r/pull/1", merged_as: "b".repeat(40) } }] as [string, string, object]]), ["run:ended", "run.ended", { result: "finished", detail: "" }]];
}
const asEvents = (l: [string, string, object][]) => l.map(([key, type, data], n): Event => ({ seq: n, run: "old", key, type, data: data as Body, at: new Date(n * 60_000) }));
test("only merged runs with approved hidden tests are repeated, and the others say why not", () => {
  const m = measurable(real).get("builder")!, run = { id: "old", definition: "d", pipeline: "change", product: "linkding", feature: "f" }, d = { ...real, features: { f: { title: "Share" } } }, of = (o: Parameters<typeof log>[0], x: Definition = d, as = m) => taskOf(as, { run, d: x, events: asEvents(log(o)) }) as any;
  const { task } = of({ plan: planned(["httpx"]) }); assert.equal(task.title, "Share"); assert.deepEqual(task.at, { commit: "a".repeat(40), packages: ["httpx"], hosts: [] }); assert.deepEqual(task.seeds.map((s: any) => [s.output, s.key]), [["requirements", "define#2/1:agent"], ["plan", "plan#1/1:agent"]], "the last version, and no content");
  assert.deepEqual(of({}, d, measurable(real).get("planner")!).task.seeds.map((s: any) => s.output), ["requirements"], "a planner does not get the old plan");
  assert.equal(of({ merged: false }), null); assert.match(of({ approved: "other" }).why, /nobody approved the last result of "plan"/); assert.match(of({ override: true }).why, /a person accepted a failed check/); assert.match(of({ plan: planned([], 2) }).why, /2 parts/); assert.match(of({ base: null }).why, /from which commit/);
  const without = structuredClone(d); delete without.products.linkding!.components.app!.commands.test; assert.match(of({}, without).why, /no command "test"/); const old = structuredClone(d); old.stages.build!.gates = []; assert.match(of({}, old).why, /no hidden tests/);
  const two = structuredClone(d); two.products.linkding!.components.web = two.products.linkding!.components.app!; assert.match(of({}, two).why, /several parts/);
  assert.equal(taskOf(m, { run: { ...run, pipeline: "trial" }, d, events: asEvents(log()) }), null, "a trial is never a task of another one");
});
test("a trial opens only the addresses that were approved for the old run", async () => {
  const m = measurable(real), run = { id: "old", definition: "d", pipeline: "change", product: "linkding", feature: "f" }, d = { ...real, features: { f: { title: "Share" } } }, of = (o: Parameters<typeof log>[0], role = "planner") => (taskOf(m.get(role)!, { run, d, events: asEvents(log(o)) }) as any).task;
  assert.deepEqual(of({ plan: asking("api.example.org"), opens: opens("api.example.org") }).at.hosts, ["api.example.org"]); assert.deepEqual(of({ plan: asking("api.example.org"), opens: opens("api.example.org") }, "builder").at.hosts, ["api.example.org"]); assert.deepEqual(of({}).at.hosts, []);
  assert.deepEqual(of({ plan: asking("api.example.org") }).at.hosts, [], "that a plan asked is not enough: the approval must say that it opened"); assert.deepEqual(of({ plan: asking("api.example.org"), opens: [{ component: "web", name: "api.example.org", why: "" }] }).at.hosts, [], "nor is the address of another part");
  const p = structuredClone(real.products.linkding!); p.components.app!.at = { commit: "c", packages: [], hosts: ["api.example.org"] }; const plan = asking("api.example.org", "other.example.org"), { phases, problems } = readPlan(p, plan); assert.deepEqual(problems, []);
  assert.deepEqual([phases[0]!.changes[0]!.hosts!.map((h) => h.name), phases[0]!.changes[0]!.closed], [["api.example.org"], ["other.example.org"]]); assert.match(readPlan(p, asking("*.example.org")).problems.join(), /not an exact host name/, "a wrong name is as wrong as ever");
  const valid = (product: typeof p) => PLAN_CHECKS["plan-valid"]!({ artifact: plan, product, stage: { ...real.stages.plan!, approval: "never" }, earlier: {} } as unknown as GateInput); assert.equal((await valid(p)).pass, true); assert.equal((await valid(p)).remarks, undefined, "nobody is asked to approve it"); assert.match((await valid(real.products.linkding!)).detail!, /nobody approves plans in this factory/, "ordinary runs are as before");
});
test("a run whose plan used a test key is not repeated, because a trial never gets one", () => {
  const run = { id: "old", definition: "d", pipeline: "change", product: "linkding", feature: "f" }, d = { ...real, features: { f: { title: "Share" } } }, p = asking("api.example.org"); (p.body as any).phases[0].changes[0].hosts[0].key = { name: "EXAMPLE_TEST_KEY", variable: "EXAMPLE_API_KEY", header: "x-key: {key}", requests: ["GET /v1"] };
  for (const role of ["builder", "planner"]) assert.match((taskOf(measurable(real).get(role)!, { run, d, events: asEvents(log({ plan: p, opens: opens("api.example.org") })) }) as any).why, /^its plan used a test key, and a trial never gets one$/);
});
test("a trial takes over no request, no live product and no preview, and no run with a design", () => {
  const m = measurable(real).get("builder")!, run = { id: "old", definition: "d", pipeline: "change", product: "linkding", feature: "f" }, d = structuredClone(real); d.features = { f: { id: "f", title: "Share", product: "linkding", outside: ["words of strangers"], requests: ["github:1"], groups: [["github:1"]] } };
  const app = d.products.linkding!.components.app!; app.live = { environment: "production", url: "https://x.example.com", ready: "/", version: { path: "/v", json: null }, minutes: 5, tests: "hidden", values: {}, data: [] }; app.preview = { env: {}, about: "" };
  const { task } = taskOf(m, { run, d, events: asEvents(log()) }) as any, x = definitionOf(d, m, "linkding", task, { id: "t", role: "builder", arm: "new", nr: 1, max_usd: 1, rule: ruleFor(3, 1) }), c = x.products.linkding!.components.app!;
  assert.deepEqual(x.features, { f: { id: "f", title: "Share", product: "linkding" } }); assert.deepEqual([c.live, c.preview, c.start], [undefined, undefined, app.start]); assert.deepEqual(Object.values(x.stages).map((s) => [s.id, s.effects, s.deploys, s.approval]), [["build", [], undefined, "never"]]);
  assert.match((taskOf(m, { run: { ...run, pipeline: "screens" }, d, events: asEvents(log()) }) as any).why, /approved design, and a trial cannot judge screens/);
});
test("a folder cannot use the name of the trial pipeline, and a planner gets only the packages of the old task", () => {
  const dir = folder(); try {
    writeFileSync(path.join(dir, "factory.yaml"), readFileSync(path.join(dir, "factory.yaml"), "utf8").replace("  change:", "  trial: [plan]\n  change:")); assert.throws(() => loadDefinition(dir), /pipelines\.trial: this name is taken/);
  } finally { rmSync(dir, { recursive: true }); }
  const p = structuredClone(real.products.linkding!); p.components.app!.at = { commit: "c", packages: ["httpx"], hosts: [] };
  assert.deepEqual(readPlan(p, planned(["httpx"])).problems, []); assert.match(readPlan(p, planned(["httpx", "flask"])).problems.join(), /nobody approved the package flask for this task\. Use only httpx/); assert.deepEqual(readPlan(real.products.linkding!, planned(["flask"])).problems, [], "ordinary runs are as before");
});
test("the highest possible cost counts every attempt, and stops at the limit of the trial", () => {
  const m = measurable(real).get("builder")!, d = structuredClone(real); d.limits.repair_rounds = 2; d.limits.max_cost_usd = 100; d.roles.builder!.budget_usd = 1; const dear = structuredClone(d); dear.roles.builder!.budget_usd = 2;
  assert.equal(mostOf(m, [d, dear], 6, 1000, 3), 3 * 3 * 1 + 3 * 3 * 2); assert.equal(mostOf(m, [d, dear], 6, 10, 3), 10 + 3 * 2);
  d.limits.max_cost_usd = dear.limits.max_cost_usd = 1; assert.equal(mostOf(m, [d, dear], 6, 1000, 3), 6 * 3, "a run ends at its own limit, after one more attempt");
});
test("the folder remembers which version of a role was accepted", () => {
  const dir = folder(); try {
    const d = loadDefinition(dir).definition; assert.equal(unmeasured(dir, d).length, 2); accept(dir, "builder", { print: printOf(d.roles.builder!), trial: "trial-1", by: "x", at: "2027-01-01T00:00:00Z" });
    assert.deepEqual(unmeasured(dir, d), ['The role planner has no accepted trial. "trial start" compares two versions of it']); d.roles.builder!.minutes++; assert.match(unmeasured(dir, d).join(), /builder changed after trial-1, which x accepted on 2027-01-01/);
  } finally { rmSync(dir, { recursive: true }); }
});
test("a run in the log: done, not done, or nobody can tell", () => {
  const hidden = (outcome: string) => ["g", "gates.finished", { results: [{ id: "hidden-tests", outcome }] }] as [string, string, object], end = (result: string) => ["run:ended", "run.ended", { result, detail: "" }] as [string, string, object], over = (measured: boolean) => ["trial:over", "trial.over", { measured, why: "x", reason: "because" }] as [string, string, object];
  const of = (...l: [string, string, object][]) => resultOf(asEvents(l), "hidden-tests"); assert.equal(of(hidden("fail")).state, "going"); assert.equal(of(hidden("fail"), hidden("pass"), end("finished")).state, "done"); assert.equal(of(hidden("pass"), hidden("skipped"), end("finished")).state, "unknown"); assert.equal(of(end("finished")).state, "unknown");
  assert.equal(of(over(true), end("stopped")).state, "not done"); assert.equal(of(over(false), end("stopped")).state, "unknown"); assert.equal(of(end("stopped")).state, "unknown"); assert.equal(of(end("failed")).state, "unknown");
  const r = of(["a", "work.started", { topic: "k:agent" }], ["k:agent", "agent.finished", { cost_usd: 0.5 }], ["x", "gate.result", { cost_usd: 0.25 }]); assert.deepEqual([r.usd, r.attempts, r.minutes], [0.75, 1, 1]);
});
test("a trial starts from the old commit, also when its knowledge is checked", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "trial-git-")); try {
    const git = (...a: string[]) => sh("git", ["-c", "user.name=a", "-c", "user.email=a@localhost", ...a], { cwd: path.join(dir, "code") }), c = { ...real.products.linkding!.components.app!, repository: "./code" }; mkdirSync(path.join(dir, "code"));
    await git("init", "-q", "-b", "main"); writeFileSync(path.join(dir, "code/a.txt"), "old words"); await git("add", "."); await git("commit", "-qm", "one"); const first = (await git("rev-parse", "HEAD")).toString().trim();
    writeFileSync(path.join(dir, "code/a.txt"), "new words"); await git("commit", "-qam", "two"); const second = (await git("rev-parse", "HEAD")).toString().trim(), repos = new Repos(new Home(path.join(dir, "home")), dir), check = sourceCheck(repos);
    const at = (commit: string) => ({ ...c, at: { commit, packages: [], hosts: [] } }); assert.equal(await repos.head(c), second); assert.equal(await repos.head(at(first)), first); await assert.rejects(repos.head(at("d".repeat(40))), /is not in \.\/code any more/);
    const of = (x: typeof c) => ({ ...real.products.linkding!, components: { app: x } }); assert.equal(await check(of(c), { path: "a.txt", contains: "new" }), true); assert.equal(await check(of(at(first)), { path: "a.txt", contains: "new" }), false); assert.equal(await check(of(at(first)), { path: "a.txt", contains: "old" }), true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// The engine

/** A copy of a real factory folder. */
function folder(): string { const dir = mkdtempSync(path.join(tmpdir(), "trial-")); cpSync(path.join(here, "linkding"), dir, { recursive: true }); rmSync(path.join(dir, "trials.json"), { force: true }); return dir; }
type Lab = Awaited<ReturnType<typeof lab>> & { root: string; old: (id: string, o?: Parameters<typeof log>[0]) => Promise<void>; begin: (now: string, next: string, o?: { role?: string; times?: number; max_usd?: number }) => Promise<string>; end: (id: string, ms?: number) => Promise<Awaited<ReturnType<typeof judged>>[number]>; cli: (...a: string[]) => Promise<{ code: number | null; out: string }> };
const it = (name: string, setup: Parameters<typeof lab>[0], fn: (l: Lab) => Promise<void>) => test(name, db, async () => {
  const l = await lab({ worker: "trial-worker.ts", ...setup }), root = folder();
  const begin: Lab["begin"] = async (now, next, o = {}) => {
    const role = o.role ?? "builder", file = path.join(root, "roles", `${role}.md`), other = path.join(l.dir, "next.md"); writeFileSync(file, now); writeFileSync(other, next);
    const p = await prepare(l.store, { root, role, file: other, product: "linkding", max_usd: o.max_usd ?? 50, times: o.times ?? 3, tasks: [] }); await l.store.createTrial(p.trial, p.runs); return p.trial.id;
  };
  // Counted first: a run that ends between the two looks would otherwise leave an old verdict.
  const end: Lab["end"] = async (id, ms = 60_000) => { for (const until = Date.now() + ms; ; await sleep(50)) { const ends = await l.store.pool.query("SELECT count(*) AS n FROM factory.trial_runs t JOIN factory.events e ON e.run = t.run AND e.type = 'run.ended' WHERE t.trial = $1", [id]), x = (await judged(l.store, id))[0]!; if (Number(ends.rows[0].n) === x.runs.length) return x; if (Date.now() > until) throw new Error(`stuck: ${JSON.stringify(x.verdict)}\n${l.errors()}`); } };
  const cli: Lab["cli"] = (...a) => new Promise((ok) => { const p = spawn(process.execPath, [path.join(here, "src/cli.ts"), ...a, "--root", root], { env: { ...process.env, DATABASE_URL: l.url }, stdio: ["ignore", "pipe", "pipe"] }); let out = ""; p.stdout.on("data", (x) => (out += x)); p.stderr.on("data", (x) => (out += x)); p.on("exit", (code) => ok({ code, out })); });
  const old: Lab["old"] = async (id, o) => { const d = { ...structuredClone(real), features: { f: { id: "f", title: `Title of ${id}`, product: "linkding" } } }, version = hashOf(d); await l.store.saveDefinition(version, d); await l.store.createRun({ id, definition: version, pipeline: "change", product: "linkding", feature: "f" }); for (const [key, type, data] of log(o)) await l.store.append(id, key, type, data); };
  try { await l.store.setLimits({ repair_rounds: 1, max_cost_usd: 9, context_chars: 1000, max_sandboxes: 6 }); await fn({ ...l, root, old, begin, end, cli }); } finally { await l.close(); rmSync(root, { recursive: true, force: true }); }
});
const all = async (l: Lab, id: string) => (await Promise.all((await l.store.trialRuns()).filter((r) => r.trial === id).map(async (r) => (await l.store.events(r.run)).map((e) => ({ ...e, arm: r.arm }))))).flat();

it("a better builder is accepted, and a trial changes nothing outside of its own log", {}, async (l) => {
  await l.old("one"); await l.old("two", { base: "c".repeat(40) }); const before = (await l.store.events("one")).length;
  const id = await l.begin("faulty 1", "good"), [{ body: saved }] = (await l.store.pool.query("SELECT body FROM factory.trials")).rows; assert.deepEqual(saved.rule, ruleFor(3, saved.rule.seed), "the rule is there before the engine is"); assert.equal(saved.tasks.length, 2);
  const order = await l.store.unstarted(), arms = (await l.store.trialRuns()).map((r) => `${r.task} ${r.arm}`); assert.equal(order.length, 12); assert.deepEqual(order, (await l.store.trialRuns()).map((r) => r.run), "they start in this order"); assert.deepEqual(arms.slice(0, 6), ["one now", "one new", "two new", "two now", "one new", "one now"], "both sides are mixed");
  l.boot(); const { verdict: v, usd } = await l.end(id); assert.equal(v.result, "accepted", v.reason); assert.equal(v.luck, 1 / 400); assert.deepEqual([v.sides.now.done, v.sides.new.done, v.sides.new.of], [0, 6, 6]); assert.ok(v.sides.now.attempts! > 1 && v.sides.new.attempts === 1); assert.ok(Math.abs(usd - (6 * 0.1 + 6 * v.sides.now.usd!)) < 1e-9);
  const events = await all(l, id), calls = l.calls(); assert.deepEqual(l.world(), []); assert.deepEqual(events.filter((e) => ["waiting", "decision.made", "effect.started", "effect.applied"].includes(e.type)), []); assert.deepEqual(await l.store.lessons("proposed"), []); assert.deepEqual((await l.store.dueMessages()).filter((e) => e.run.startsWith("trial-")), []); assert.deepEqual(await l.store.current(), []);
  assert.deepEqual(await l.store.runsWithFailure("linkding", "app", "hidden-tests"), [], "its failures teach nothing"); assert.equal((await l.store.events("one")).length, before);
  assert.ok(!JSON.stringify(calls).includes("hidden-path") && !JSON.stringify(calls).includes("hidden-value"), "no agent sees a hidden test"); assert.deepEqual(new Set(calls.map((c) => c.input.product.components.app.at.commit)), new Set(["a".repeat(40), "c".repeat(40)])); assert.equal(calls[0].input.feature.title.startsWith("Title of"), true);
  const d = (await l.store.pool.query("SELECT body FROM factory.definitions WHERE body ? 'trial'")).rows; assert.ok(d.length > 0 && !JSON.stringify(d).includes("hidden-path"), "and no copy of it is made");
});
it("a worse builder is refused, and so is one that is as good and not cheaper", {}, async (l) => {
  await l.old("one"); await l.old("two"); l.boot(); const worse = await l.begin("good", "lazy"), w = (await l.end(worse)).verdict; assert.equal(w.result, "refused"); assert.match(w.reason, /completed fewer runs: 0 of 6/);
  const same = (await l.end(await l.begin("good", "also good"))).verdict; assert.equal(same.result, "refused"); assert.match(same.reason, /No measured gain/);
  const cheap = (await l.end(await l.begin("cost 0.3", "cost 0.2"))).verdict; assert.equal(cheap.result, "accepted", cheap.reason); assert.match(cheap.reason, /33% less/);
});
it("something that breaks around the agent is not a result, and ends the trial early", {}, async (l) => {
  await l.old("one"); await l.old("two"); await l.store.setLimits({ repair_rounds: 1, max_cost_usd: 9, context_chars: 1000, max_sandboxes: 1 }); l.boot();
  const check = await l.end(await l.begin("good", "breaks")), calls = l.calls().length; assert.equal(check.verdict.result, "not measured"); assert.match(check.verdict.reason, /the sandbox is away/); assert.ok(calls < 12, `${calls} attempts were paid`);
  const agent = await l.end(await l.begin("good", "no gateway")); assert.equal(agent.verdict.result, "not measured"); assert.match(agent.verdict.reason, /the gateway is away/);
});
it("a run of a trial that somebody stopped is not a result", {}, async (l) => {
  await l.old("one"); await l.old("two"); const id = await l.begin("good", "also good"), run = (await l.store.trialRuns())[0]!.run; assert.equal(await l.store.askStop(run, "enrike"), true); l.boot();
  const x = await l.end(id); assert.equal(x.verdict.result, "not measured", x.verdict.reason); const own = (await l.store.events(run)).map((e) => e.type); assert.ok(own.includes("trial.over")); assert.ok(!l.calls().some((c) => c.key.startsWith(`${run}/`)));
});
it("a trial stops at its own limit", {}, async (l) => {
  await l.old("one"); await l.old("two"); await l.store.setLimits({ repair_rounds: 1, max_cost_usd: 9, context_chars: 1000, max_sandboxes: 2 }); l.boot();
  const x = await l.end(await l.begin("cost 1", "cost 0.5", { max_usd: 2 })); assert.equal(x.verdict.result, "not measured"); assert.match(x.verdict.reason, /limit is \$2/); assert.ok(x.usd >= 2 && x.usd <= 4, String(x.usd));
});
it("a new planner is judged by what is built from its plan, and gets no package that nobody approved", {}, async (l) => {
  await l.old("one", { plan: planned(["httpx"]) }); await l.old("two", { plan: planned(["httpx"]) }); l.boot();
  const x = await l.end(await l.begin("cost 0.5", "packages flask", { role: "planner" })), events = await all(l, x.trial.id); assert.ok(events.some((e) => e.arm === "new" && e.type === "gate.failed" && /nobody approved the package flask/.test(String(e.data.detail)))); assert.equal(x.verdict.result, "accepted", x.verdict.reason); assert.equal(x.verdict.sides.now.attempts, 2); assert.equal(x.verdict.sides.new.attempts, 3);
  const parts = await l.end(await l.begin("good", "two parts", { role: "planner" })); assert.equal(parts.verdict.result, "not measured"); assert.match(parts.verdict.reason, /has 2 parts/);
});
it("an address opens for both versions only if it was approved for the old run, and the result names the others", {}, async (l) => {
  const mine = (await l.old("open", { plan: asking("api.example.org"), opens: opens("api.example.org") }), await l.old("shut"), ["open", "shut"]), folder = loadDefinition(l.root).definition.allow_hosts; l.boot();
  const x = await l.end(await l.begin("hosts api.example.org", "hosts api.example.org,other.example.org", { role: "planner" })), events = await all(l, x.trial.id), rows = new Map(x.runs.map((r) => [r.run, r])); assert.notEqual(x.verdict.result, "not measured", x.verdict.reason);
  const reached = (stage: string, task: string) => [...new Set(l.calls().filter((c) => c.input.stage === stage && rows.get(c.input.run)?.task === task).map((c) => c.input.allow_hosts.filter((h: string) => !folder.includes(h)).join()))];
  assert.deepEqual(mine.map((t) => reached("plan", t)), [[""], [""]], "no planner reaches anything more"); assert.deepEqual(mine.map((t) => reached("build", t)), [["api.example.org"], [""]], "the same for now and new");
  const checked = (task: string) => [...new Set(readFileSync(path.join(l.dir, "checked.jsonl"), "utf8").trim().split("\n").map((t) => JSON.parse(t)).filter((c) => c.component && rows.get(c.key.split("/")[0])?.task === task).map((c) => c.hosts.filter((h: string) => !folder.includes(h)).join()))]; assert.deepEqual(mine.map(checked), [["api.example.org"], [""]], "and for the checks");
  assert.deepEqual(events.filter((e) => ["waiting", "decision.made", "gate.failed"].includes(e.type)), [], "it costs no question and no repair"); assert.equal(x.verdict.closed, "Plans asked for addresses that nobody approved for the old runs, so these stayed closed: api.example.org (in 6 runs), other.example.org (in 6 runs)");
  assert.match((await l.cli("trial", "show", x.trial.id)).out, /these stayed closed: api\.example\.org \(in 6 runs\)/);
  const same = await l.end(await l.begin("good", "also good")), built = l.calls().filter((c) => same.runs.some((r) => r.run === c.input.run)).map((c) => `${same.runs.find((r) => r.run === c.input.run)!.task} ${c.input.allow_hosts.filter((h: string) => !folder.includes(h)).join()}`); assert.deepEqual([...new Set(built)].sort(), ["open api.example.org", "shut "], "a builder gets what the old plan had"); assert.equal(same.verdict.closed, null);
});
it("an engine that is killed during a trial gives the same verdict", { crashes: true }, async (l) => {
  await l.old("one"); await l.store.setLimits({ repair_rounds: 1, max_cost_usd: 9, context_chars: 1000, max_sandboxes: 6 }); l.boot(); const id = await l.begin("faulty 1", "good", { times: 3 }), x = await l.end(id, 100_000);
  assert.ok(l.starts() > 6, `${l.starts()} starts`); assert.equal(x.verdict.result, "accepted", x.verdict.reason); assert.equal(x.verdict.luck, 1 / 20);
});
it("real work overtakes a trial, also work of another product", { script: {} }, async (l) => {
  await l.old("one"); await l.old("two"); await l.store.setLimits({ repair_rounds: 1, max_cost_usd: 9, context_chars: 1000, max_sandboxes: 1 }); l.boot();
  const id = await l.begin("slow 300", "slow 301"); while (!l.calls().length) await sleep(20);
  await l.start("fix", "notes", "", () => {}, "real"); const s = await l.drive(yes, { run: "real" }); assert.equal(s.state, "finished"); const asked = (await l.store.events("real"))[0]!.at, ended = (await l.store.events("real")).at(-1)!.at;
  const between = (await all(l, id)).filter((e) => e.type === "agent.started" && e.at > asked && e.at < ended).length, mine = l.calls().filter((c) => c.input.run === "real").length; assert.ok(mine >= 2); assert.ok(between <= mine + 2, `${between} attempts of the trial went in between ${mine} real ones`);
  const open = (await judged(l.store, id))[0]!; assert.equal(open.verdict.result, "going"); await l.end(id);
});
it("a run that began on the old code goes on as before", {}, async (l) => {
  // The same steps in the same order as before trials existed: DBOS would refuse the run otherwise.
  await l.start("fix", "notes"); l.boot(); await l.drive(() => null, { until: (s) => s.state === "waiting" }); const names = (await l.store.pool.query("SELECT function_name AS n FROM dbos.operation_outputs WHERE workflow_uuid LIKE 'run%' ORDER BY workflow_uuid, function_id")).rows.map((r) => r.n); assert.ok(names.length > 10); assert.deepEqual(names.filter((n: string) => /trial|give way|seeds/.test(n)), []);
  l.kill(); assert.equal((await l.drive(yes)).state, "finished");
});
it("the page shows the verdict for each task, and the money of a trial makes no merge look dearer", {}, async (l) => {
  await l.old("one"); await l.old("two"); l.boot(); const id = await l.begin("faulty 1", "good"); await l.end(id); await l.old("broken");
  const day = new Date().toISOString().slice(0, 10), cost = (key: string, run: string, usd: number): Cost => ({ key, day, model: "m", run, product: "linkding", stage: "build", role: "builder", usd, input: 10, output: 2, cache_read: 5, cache_write: 0 }); await l.store.saveCosts([cost("1", "one", 2), cost("2", "two", 4), cost("3", "broken", 2), cost("4", `${id}-1`, 5), cost("5", "elsewhere", 1)]);
  await l.store.saveCalls([{ id: "c1", attempt: "", run: `${id}-1`, start: `${day}T10:00:00.000Z`, product: "linkding", stage: "build", role: "builder", model: "m", provider: null, via: null, usd: 5, parts: null, charged: null, input: 10, output: 2, cache_read: 5, cache_write: 0, reasoning: null, ok: true, error: null, ms: 1 } as never]); await l.store.setCallsRead(new Date());
  const server = web({ store: l.store, home: new Home(path.join(l.dir, "home")), key: "k", by: "x", hosts: ["127.0.0.1"] }); await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  try {
    const at = `http://127.0.0.1:${(server.address() as { port: number }).port}`, cookie = (await fetch(`${at}/?key=k`, { redirect: "manual" })).headers.get("set-cookie")!.split(";")[0]!, get = async (p: string) => (await fetch(at + p, { headers: { cookie } })).json(), x = await get("/data") as Live, m = x.months[0]!, t = x.trials[0]!;
    assert.deepEqual(x.runs.map((r) => r.id).sort(), ["broken", "one", "two"]); assert.ok(x.flows.every((f) => !f.id.endsWith(".trial"))); assert.equal(x.roles.find((r) => r.id === "builder")!.jobs, 3, "its attempts are no tasks"); assert.deepEqual([m.usd, m.each, m.trials, m.other, m.products[0]!.usd, m.products[0]!.trials, m.products[0]!.merged], [14, 3, 5, 1, 8, 5, 3]);
    assert.deepEqual(x.paid.filter((p) => p.trial).map((p) => [p.run, p.product, p.usd]), [["", "linkding", 5]]); assert.ok(x.checks.every((c) => !c.stopped), "nor are its checks counted");
    assert.deepEqual([t.id, t.role, t.result, t.tasks.length], [id, "builder", "accepted", 2]); assert.deepEqual(t.tasks[0]!.new, { done: "3 of 3", cost: "$0.10", attempts: "1.0" }); assert.equal(t.tasks[0]!.now.done, "0 of 3"); assert.equal(t.all.new.done, "6 of 6");
    const c = await get(`/data/costs/${day.slice(0, 7)}`) as MonthCosts; assert.deepEqual(c.runs.map((r) => r.id).sort(), ["broken", "one", "two"]); assert.deepEqual(c.paid.map((p) => [p.title, p.trial]), [["Trial of builder (now) on one", true]]); assert.equal(c.other, null);
  } finally { server.closeAllConnections(); server.close(); }
});
it("the commands say first what it costs, start only after a yes, and accept writes the folder", {}, async (l) => {
  await l.old("one"); await l.old("two"); await l.old("bad", { override: true }); const next = path.join(l.dir, "next.md"), start = ["trial", "start", "--role", "builder", "--with", next, "--product", "linkding", "--max-usd", "40"]; writeFileSync(next, "good\n"); writeFileSync(path.join(l.root, "roles/builder.md"), "faulty 1\n");
  const no = await l.cli(...start); assert.equal(no.code, 2, no.out); assert.match(no.out, /Tasks \(2\):\n  one  Title of one/); assert.match(no.out, /bad  a person accepted a failed check/); assert.match(no.out, /3 for each task and side\. That is 12 runs/); assert.match(no.out, /Highest possible cost: \$36\.00\. Your limit for the trial is \$40\.00/); assert.match(no.out, /Nothing was started/); assert.deepEqual(await l.store.trials(), []);
  const small = await l.cli(...start, "--times", "1"); assert.match(small.out, /too small to ever be accepted.*chance of 25%/); assert.match((await l.cli(...start, "--tasks", "bad", "--yes")).out, /bad cannot be a task: a person accepted/); assert.match((await l.cli(...start.map((x) => (x === "builder" ? "reviewer" : x)), "--yes")).out, /review-bench/); assert.match((await l.cli(...start, "--times", "0")).out, /whole number from 1 to 20/);
  const yes = await l.cli(...start, "--yes"); assert.equal(yes.code, 0, yes.out); const id = yes.out.match(/^trial-[0-9a-f]{8}$/m)![0]; assert.match((await l.cli("trial", "accept", id, "--by", "x")).out, /did not accept the new version: 0 of 12 runs are done/); l.boot(); await l.end(id);
  const show = await l.cli("trial", "show", id); assert.match(show.out, /Accepted  builder on linkding, 2 tasks, 3 times each/); assert.match(show.out, /^one +0 of 3 +\$0\.\d\d +\d\.\d +3 of 3 +\$0\.10 +1\.0 +Title of one$/m);
  const done = await l.cli("trial", "accept", id, "--by", "x"); assert.equal(done.code, 0, done.out); assert.equal(readFileSync(path.join(l.root, "roles/builder.md"), "utf8"), "good\n"); const kept = JSON.parse(readFileSync(path.join(l.root, "trials.json"), "utf8")); assert.deepEqual([kept.builder.trial, kept.builder.by], [id, "x"]);
  const valid = await l.cli("validate"); assert.equal(valid.code, 0, valid.out); assert.match(valid.out, /Note: The role planner has no accepted trial/); assert.ok(!/role builder/.test(valid.out));
  writeFileSync(path.join(l.root, "roles/builder.md"), "something else\n"); assert.match((await l.cli("trial", "accept", id, "--by", "x")).out, /neither the old nor the new version/); assert.equal(readFileSync(path.join(l.root, "roles/builder.md"), "utf8"), "something else\n");
  assert.ok(existsSync(path.join(l.root, "trials.json")));
});
