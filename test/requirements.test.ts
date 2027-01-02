// Requirements and hidden tests, with a pretend agent. The live test has the same with real sandboxes.
import "./tidy.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadDefinition } from "../src/engine/definition.ts";
import { runScenario } from "../src/quality/accept.mjs";
import { forPeople, inWords, openPart, requirementProblems } from "../src/quality/requirements.mjs";
import { find, validateScenario } from "../src/quality/scenario.mjs";
import { runOf } from "../src/web/live.ts";
import { viewOf } from "../src/web/view.ts";
import { WANTED } from "../src/fake/fake.ts";
import { ADMIN, lab, yes } from "./lab.ts";
import type { Waiting } from "../src/engine/status.ts";
import type { Event } from "../src/engine/store.ts";
import type { Definition } from "../src/engine/types.ts";

const db = { skip: ADMIN ? false : "set DATABASE_URL to run this", timeout: 120_000 };
type Lab = Awaited<ReturnType<typeof lab>>;
const copy = (change: (r: any) => void) => { const r = structuredClone(WANTED) as any; change(r); return requirementProblems(r, ["token"]); };
/** Words that only the hidden part has. */
const HIDDEN = ["/hidden-path", "hidden-value", "A stranger tries"];
const clean = (what: unknown, where: string) => { const t = JSON.stringify(what); for (const w of HIDDEN) assert.ok(!t.includes(w), `${where} holds "${w}"`); };

test("requirements are read strictly", () => {
  assert.deepEqual(copy(() => {}), []);
  assert.match(copy((r) => { r.tests = r.hidden.scenarios; }).join(), /unknown field "tests"/, "a hidden test cannot hide in another field");
  assert.match(copy((r) => { r.acceptance[0].test = "x"; }).join(), /unknown field "test"/);
  assert.match(copy((r) => { r.hidden.scenarios.pop(); }).join(), /AC-2 has no hidden scenario/);
  assert.match(copy((r) => { r.hidden.scenarios[0].covers = ["AC-9"]; }).join(), /AC-9, which the contract does not have/);
  assert.match(copy((r) => { r.outcome.metric.baseline = "about ten"; }).join(), /measured, or null/);
  assert.match(copy((r) => { r.hidden.scenarios[0].steps[0].request.path = "/x/{{thing}}"; }).join(), /nothing gives a value for \{\{thing\}\}/);
  assert.match(copy((r) => { delete r.hidden; }).join(), /hidden: must be a mapping/);
  for (const odd of [null, [], "x", {}, { hidden: 1 }, { acceptance: [null], hidden: { scenarios: [null] } }]) { assert.ok(requirementProblems(odd).length); assert.equal(typeof forPeople(odd), "string"); }
});
test("what agents may read never holds a hidden test", () => {
  clean(openPart({ ...WANTED, extra: "/hidden-path" }), "the open part"); clean(inWords(WANTED), "the words"); assert.match(inWords(WANTED), /AC-1: A note can be shared/);
  assert.match(forPeople(WANTED), /hidden-path/, "a person sees everything");
});
test("a scenario keeps its cookies, reads pages, and a pattern cannot hang the engine", async () => {
  const seen: any[] = [], answers = [{ status: 200, text: '<input name="csrf" value="abc">', headers: {}, ms: 1 }, { status: 302, text: "", headers: { location: "/home" }, ms: 1 }];
  const s = { id: "S-1", title: "t", covers: ["AC-1"], steps: [{ request: { path: "/login" }, expect: { status: 200, body_lacks: "error" }, capture: { csrf: { matches: 'value="([^"]+)"' } } }, { request: { method: "POST", path: "/login", form: { csrf: "{{csrf}}" } }, expect: { status: 302, headers: { Location: "/home" } } }] };
  assert.deepEqual(validateScenario(s), []);
  assert.equal((await runScenario(async (q: any) => { seen.push(q); return answers.shift(); }, s, {})).passed, true); assert.equal(seen[1].form.csrf, "abc");
  assert.ok(validateScenario({ ...s, steps: [{ ...s.steps[0], capture: { x: { matches: "no group" } } }] }).length); assert.ok(validateScenario({ ...s, steps: [{ request: { path: "/", json: 1, form: {} }, expect: { status: 200 } }] }).length);
  const from = Date.now(); assert.equal(find("^(a+)+$", `${"a".repeat(40)}b`), null); assert.ok(Date.now() - from < 5000);
});
test("a kept value stays what it was in JSON, and is text everywhere else", async () => {
  const made: any = { id: 7, name: "seven", tags: [3, 4], none: null, sly: { exists: true }, sum: 2 }, sent: any[] = [];
  // The second answer is what the test looks at.
  const run = async (expect: object, answer: unknown, request: object = {}, first: any = made) => {
    const answers = [first, answer], s = { id: "S-1", title: "t", covers: ["AC-1"], steps: [{ request: { path: "/" }, expect: { status: 200 }, capture: { id: "id", tags: "tags", none: "none", sly: "sly", sum: "sum", page: { matches: '"id":"?(\\d+)' } } }, { request: { path: "/", ...request }, expect: { status: 200, ...expect } }] };
    assert.deepEqual(validateScenario(s), []);
    return (await runScenario(async (q: any) => { sent.push(q); return { status: 200, text: JSON.stringify(answers.shift()), headers: { "x-id": "7", location: "/things/7" }, ms: 1 }; }, s, {})).detail;
  };
  const json = (wanted: unknown, answer: unknown, first?: any) => run({ json: { "results.0.id": wanted } }, { results: [{ id: answer }] }, {}, first);
  // The first research run: "results.0.id is 7, expected "7"".
  assert.equal(await json("{{id}}", 7), ""); assert.equal(await json("{{ id }}", 7), ""); assert.equal(await json({ equals: "{{id}}" }, 7), "");
  assert.equal(await json("{{id}}", 8), "step 2: results.0.id is 8, expected 7"); assert.equal(await json("{{id}}", "7"), 'step 2: results.0.id is "7", expected 7');
  assert.equal(await json(7, "7"), 'step 2: results.0.id is "7", expected 7'); assert.notEqual(await json("{{id}}", 7, { ...made, id: "7" }), "", "it was a text when it was kept");
  assert.equal(await json("{{id}}", undefined), "step 2: results.0.id is undefined, expected 7"); assert.notEqual(await json("{{none}}", 0), "");
  assert.equal(await json({ contains: "{{id}}" }, [5, 7]), ""); assert.notEqual(await json({ contains: "{{id}}" }, [5, 77]), ""); assert.equal(await json({ contains: "{{id}}" }, "number 7"), ""); assert.equal(await json({ matches: "{{id}}" }, "a7"), "");
  assert.equal(await json("{{tags}}", [3, 4]), ""); assert.equal(await json(["{{id}}", "{{sum}}"], [7, 2]), ""); assert.notEqual(await json(["{{id}}"], ["7"]), "");
  assert.equal(await json({ min: "{{id}}" }, 7), ""); assert.notEqual(await json({ min: "{{id}}" }, 6), ""); assert.notEqual(await json({ max: "{{id}}" }, 8), ""); assert.equal(await json({ length: "{{sum}}" }, [1, 2]), "");
  assert.notEqual(await json({ min: "{{none}}" }, 5), "", "no value is not 0"); assert.equal(await json({ min: "{{page}}" }, 7), "");
  assert.notEqual(await json("{{sly}}", 1), "", "what the product answers never becomes a check"); assert.equal(await json("{{sly}}", { exists: true }), "");
  assert.equal(await json("no. {{id}}", "no. 7"), ""); assert.equal(await json("{{page}}", "7"), "");
  // Paths, headers, forms and pages are text.
  sent.length = 0;
  assert.equal(await run({ headers: { "X-Id": "{{id}}", Location: { equals: "/things/{{id}}" } }, body_contains: ["{{id}}", "{{page}}"], body_lacks: "{{sum}}" }, { id: 7 }, { method: "PUT", path: "/things/{{id}}?q={{id}}", headers: { "x-id": "{{id}}" }, json: { id: "{{id}}", tags: ["{{id}}", "{{sum}}"], all: "{{tags}}", name: "n{{id}}" } }), "");
  assert.deepEqual(sent[1], { method: "PUT", path: "/things/7?q=7", headers: { "x-id": "7" }, json: { id: 7, tags: [7, 2], all: [3, 4], name: "n7" } });
  assert.equal(await run({}, {}, { method: "POST", form: { id: "{{id}}" } }), ""); assert.deepEqual(sent[3].form, { id: "7" });
});
test("one check can name several texts, and each of them counts", async () => {
  const s = (expect: object) => ({ id: "S-1", title: "t", covers: ["AC-1"], steps: [{ request: { path: "/" }, expect: { status: 200, ...expect } }] });
  const run = async (expect: object) => (await runScenario(async () => ({ status: 200, text: "one two", headers: {}, ms: 1 }), s(expect), { second: "two" })).detail;
  assert.deepEqual(validateScenario(s({ body_contains: ["one", "two"], body_lacks: ["three"] })), []);
  assert.equal(await run({ body_contains: ["one", "{{second}}"], body_lacks: ["three"] }), await run({}));
  assert.match(await run({ body_contains: ["one", "three"] }), /does not contain "three"/); assert.match(await run({ body_lacks: ["three", "{{second}}"] }), /contains "two"/);
  for (const bad of [[], [""], [1], {}]) assert.equal(validateScenario(s({ body_lacks: bad })).length, 1);
});
test("a factory folder cannot leave hidden tests unused, unapproved or without a product to start", () => {
  const with_ = (file: string, from: string | RegExp, to: string) => { const dir = mkdtempSync(path.join(tmpdir(), "factory-")); cpSync(path.join(import.meta.dirname, "../linkding"), dir, { recursive: true }); const f = path.join(dir, file), t = readFileSync(f, "utf8"); assert.notEqual(t.replace(from, to), t); writeFileSync(f, t.replace(from, to)); return () => loadDefinition(dir); };
  const gate = /^ *- \{ id: hidden-tests.*\n/m;
  assert.throws(with_("stages/build.yaml", gate, ""), /no later stage has the gate hidden-tests/);
  assert.throws(with_("factory.yaml", "[define, plan,", "[plan,"), /an earlier stage must output requirements/);
  assert.throws(with_("factory.yaml", "[define, plan,", "[plan, define,"), /must come before the plan/);
  assert.throws(with_("stages/define.yaml", "approval: always", "approval: never"), /approval: always/);
  assert.throws(with_("stages/define.yaml", "approval: always", "approval: always\neffects: [branch]"), /no effect may take them anywhere/);
  assert.throws(with_("products/linkding.yaml", /    start:[\s\S]*?(?=    # New packages)/, ""), /say under "start" how to start it/);
  assert.throws(with_("products/linkding.yaml", "ready: /health", "ready: health"), /start\.ready/);
});

/** "fix" on notes, with a stage before it that writes requirements. */
const begin = async (l: Lab, id = "run", change: (d: Definition) => void = () => {}) => l.start("fix", "notes", "", (d) => {
  const gate = { id: "hidden-tests", check: "hidden-tests", run: null, level: "overridable" as const, wait_minutes: 1, watch: false };
  d.stages.define = { id: "define", role: "analyst", output: "requirements", per: "run", gates: [gate], approval: "always", effects: [], repairs: null };
  d.stages.build!.gates.push(gate); d.pipelines.fix = ["define", ...d.pipelines.fix!];
  change(d);
}, id);
const one = { phases: [{ name: "All", changes: [{ component: "app", task: "Do it" }] }] };

test("a fault that only a hidden test notices goes back, and nothing hidden reaches another agent", db, async () => {
  const l = await lab({ script: { plan: one, faulty: ["build/app"] } });
  try {
    await begin(l); l.boot(); const asked: string[] = [];
    assert.equal((await l.drive((w) => { asked.push(w.topic); return w.topic === "define#1/approval" ? { decision: "changes", note: "hidden-value should be another one" } : yes(); })).state, "finished");
    assert.deepEqual(asked, ["define#1/approval", "define#2/approval", "check@1#1/approval"]);
    const calls = l.calls(), events = await l.store.events("run"), of = (s: string) => calls.filter((c) => c.input.stage === s).map((c) => c.input);
    assert.equal(of("build").length, 2, "one repair"); assert.match(of("build")[1].feedback, /hidden-tests: .*AC-2: Nobody else can read it/);
    for (const c of calls) if (c.input.stage !== "define") clean(c.input, `the input of ${c.input.stage}`);
    assert.equal(of("plan")[0].earlier.requirements.body.acceptance[1].id, "AC-2", "others do get the criteria"); assert.equal(of("build")[0].earlier.requirements.body.acceptance.length, 2);
    assert.equal(of("define")[1].previous.body.hidden.scenarios.length, 2, "whoever wrote the tests gets them back for a repair"); assert.match(of("define")[1].feedback, /another one/);
    clean(await l.store.lessons("proposed"), "the lessons"); clean(l.world(), "the outside world");
    // The log and the page are for people, so they do hold them.
    const row = (await l.store.run("run"))!, d = await l.store.definition("run"), shown = (e: typeof events) => runOf({ row, d, events: e, v: viewOf(row, d, e) }, false);
    const all = shown(events); assert.ok(all.requirements!.title); assert.ok(all.requirements!.acceptance.some((a) => /Nobody else can read it/.test(a.text))); assert.match(JSON.stringify(all.hidden), /hidden-path/);
    const first = shown(events.slice(0, events.findIndex((e) => e.type === "waiting") + 1)); assert.equal(first.question!.kind, "requirements"); assert.ok(first.question!.answers!.includes("approve")); assert.equal(first.hidden!.length, 2);
  } finally { await l.close(); }
});
test("malformed requirements go back before a person is asked, and never become a lesson", db, async () => {
  const l = await lab({ script: { plan: one, badly: true } });
  try {
    await begin(l); await begin(l, "second"); l.boot();
    for (const run of ["run", "second"]) { const s = await l.drive(() => null, { run, until: (x) => x.state === "waiting" }); assert.equal(s.waiting[0]!.why, "blocked"); assert.match(s.waiting[0]!.reason, /unknown field "tests"/); assert.ok(!s.waiting[0]!.allowed.includes("override")); }
    assert.deepEqual(await l.store.lessons("proposed"), []); assert.ok(l.calls().every((c) => c.input.stage === "define"));
  } finally { await l.close(); }
});
test("a change that keeps failing a hidden test stops, and a person can accept it", db, async () => {
  const l = await lab({ script: { plan: one, always_faulty: ["build/app"] } });
  try {
    await begin(l); l.boot(); const s = await l.drive((w) => (w.why === "approval" ? yes() : null), { until: (x) => x.waiting[0]?.why === "blocked" });
    assert.match(s.waiting[0]!.reason, /same failure happened twice[\s\S]*AC-2/); clean(s.waiting, "the question"); assert.ok(s.waiting[0]!.allowed.includes("override")); assert.equal(l.world().length, 0);
    assert.equal((await l.drive((w) => ({ decision: w.why === "blocked" ? "override" : "approve" }))).state, "finished");
  } finally { await l.close(); }
});

/** The build of "begin" with a reviewer behind the hidden tests, as in linkding. */
const reviewed = (d: Definition) => { d.stages.build!.gates.push({ id: "review", check: "review", run: null, level: "overridable", wait_minutes: 1, watch: false, role: "builder" }); };
const accept = (w: Waiting) => ({ decision: w.why === "blocked" ? "override" : "approve" });
const rounds = (events: Event[]) => events.filter((e) => e.type === "gates.finished" && e.data.stage === "build").map((e) => ({ key: e.key, ran: e.data.ran, accepted: e.data.accepted, artifact: e.data.artifact, ...Object.fromEntries((e.data.results as any[]).map((r) => [r.id, r.outcome])) }) as any);
const builds = (l: Lab) => l.calls().filter((c) => c.input.stage === "build").map((c) => c.input);

test("after a person accepts a hidden test's failure, the review that was put off runs on the same version", db, async () => {
  const l = await lab({ script: { plan: one, always_faulty: ["build/app"] } });
  try {
    await begin(l, "run", reviewed); l.boot(); const asked: string[] = [];
    const s = await l.drive((w) => { asked.push(w.topic); return accept(w); }); assert.equal(s.state, "finished");
    assert.deepEqual(asked, ["define#1/approval", "build@1#1/app/2/blocked", "check@1#1/approval"]);
    const events = await l.store.events("run"), all = rounds(events), [, before, after] = all;
    assert.equal(all.length, 3); assert.deepEqual([before.review, after.review, after["hidden-tests"]], ["skipped", "pass", "fail"]); assert.equal(after.artifact, before.artifact);
    assert.deepEqual([after.ran, after.accepted], [["review"], ["hidden-tests"]], "nothing that has a result runs again");
    assert.equal(builds(l).length, 2, "the agent has nothing to do"); assert.ok(!events.some((e) => e.type === "gate.failed" && e.key.startsWith("build@1#1/app/3")), "what was accepted is no new failure");
    assert.equal(s.cost_usd, 0.65, "four pieces of agent work and one review"); assert.ok(Math.abs((await l.store.spent("run")).usd - 0.65) < 0.001);
    const u = await l.store.usage(); assert.deepEqual([u.working, u.held], [0, 0]);
    // The page: the review stands in the log after the answer, and next to the approval with everything else.
    const row = (await l.store.run("run"))!, d = await l.store.definition("run"), v = viewOf(row, d, events), log = v.stations.find((x) => x.id === "build")!, texts = log.entries.map((e) => e.text), at = texts.indexOf("After the failure was accepted. Read by a second agent");
    assert.ok(at > texts.findIndex((t) => /answered: override/.test(t)), texts.join("\n")); assert.equal(texts.filter((t) => t === "Hidden tests").length, 2, "not told a third time"); assert.ok(Math.abs(log.cost - 0.45) < 0.001);
    const waits = events.slice(0, events.findIndex((e) => e.key === "check@1#1/approval:waiting") + 1), shown = runOf({ row, d, events: waits, v: viewOf(row, d, waits) }, false);
    assert.equal(shown.question!.kind, "change"); assert.ok(shown.checks!.some((c) => c.name === "Hidden tests: not passed" && c.outcome === "fail")); assert.ok(shown.checks!.some((c) => c.name === "Read by a second agent" && c.outcome === "pass"));
  } finally { await l.close(); }
});
test("what the review finds after an acceptance is repaired, and the new version is tested in full", db, async () => {
  const l = await lab({ script: { plan: one, always_faulty: ["build/app"], mistaken: ["build/app"] } });
  try {
    await begin(l, "run", reviewed); l.boot(); const asked: string[] = [];
    assert.equal((await l.drive((w) => { asked.push(w.topic); return accept(w); })).state, "finished");
    const events = await l.store.events("run"), all = rounds(events), work = builds(l), found = all.findIndex((r) => r.review === "fail");
    assert.deepEqual([all[found].ran, all[found]["hidden-tests"]], [["review"], "fail"]);
    assert.equal(work[2].feedback, "review: A second agent proved a problem", "the accepted failure is not sent back");
    const next = all[found + 1]; assert.notEqual(next.artifact, all[found].artifact); assert.equal(next.accepted, undefined); assert.deepEqual([next["hidden-tests"], next.review], ["fail", "skipped"], "the acceptance does not reach a new version");
    assert.equal(asked.filter((t) => t.endsWith("/blocked")).length, 2, "the new version needs an answer of its own"); assert.equal(all.at(-1).review, "pass");
    for (const c of l.calls()) if (c.input.stage !== "define") clean(c.input, `the input of ${c.input.stage}`);
    clean(await l.store.lessons("proposed"), "the lessons"); clean(l.world(), "the outside world");
  } finally { await l.close(); }
});
test("a finding that no repair removes is asked about again, without what was accepted", db, async () => {
  const l = await lab({ script: { plan: one, always_faulty: ["build/app"], mistaken: ["build/app"] } });
  try {
    // Without a repair round, the finding itself becomes the question.
    await begin(l, "run", (d) => { reviewed(d); d.limits.repair_rounds = 0; }); l.boot(); const blocked: Waiting[] = [];
    assert.equal((await l.drive((w) => { if (w.why === "blocked") blocked.push(w); return accept(w); })).state, "finished");
    assert.deepEqual(blocked.map((w) => w.topic), ["build@1#1/app/1/blocked", "build@1#1/app/2/blocked"]); assert.equal(blocked[0]!.artifact, blocked[1]!.artifact);
    assert.match(blocked[1]!.reason, /review: A second agent proved a problem/); assert.doesNotMatch(blocked[1]!.reason, /hidden-tests/); assert.ok(blocked[1]!.allowed.includes("override"));
    assert.equal(builds(l).length, 1); assert.equal(rounds(await l.store.events("run")).length, 2, "nothing is left to run after the second answer");
  } finally { await l.close(); }
});
test("kills around an acceptance change nothing, and the review is paid once", db, async () => {
  // Only from the question to the end of the checks after it. crash.test.ts does all other places.
  const run = async (crashes?: string) => {
    const l = await lab({ script: { plan: one, always_faulty: ["build/app"], mistaken: ["build/app"] }, ...(crashes ? { crashes } : {}) });
    try {
      await begin(l, "run", reviewed); l.boot(); const s = await l.drive(accept, { ms: 110_000 }); assert.equal(s.state, "finished");
      const points = crashes ? readFileSync(path.join(l.dir, "crashes.txt"), "utf8").trim().split("\n") : [], events = await l.store.events("run");
      return { points, starts: l.starts(), cost: s.cost_usd, reviews: events.filter((e) => e.type === "gate.result" && e.data.cost_usd).map((e) => e.key), facts: Object.fromEntries(events.map((e) => [e.key, { type: e.type, data: e.data }]).sort()), world: l.world().map((w) => w.key) };
    } finally { await l.close(); }
  };
  const [calm, killed] = await Promise.all([run(), run("build@1#1/app/(2/blocked|3)")]);
  assert.equal(killed.starts, killed.points.length + 1);
  for (const p of ["decided build@1#1/app/2/blocked", "work queued build@1#1/app/3:gates", "work reserved build@1#1/app/3:gates", "gates after build@1#1/app/3", "work released build@1#1/app/3:gates"]) assert.ok(killed.points.includes(p), p);
  assert.deepEqual(killed.facts, calm.facts); assert.deepEqual(killed.world, calm.world); assert.equal(killed.cost, calm.cost); assert.deepEqual(killed.reviews, calm.reviews); assert.equal(calm.reviews.length, 2, "one for each version");
});
test("an acceptance with nothing put off goes on at once, as before", db, async () => {
  const l = await lab({ script: { plan: one, always_faulty: ["build/app"] } });
  try {
    // The review comes first here, so it already has its result.
    await begin(l, "run", (d) => { reviewed(d); d.stages.build!.gates.unshift(d.stages.build!.gates.pop()!); }); l.boot();
    assert.equal((await l.drive(accept)).state, "finished");
    const events = await l.store.events("run"), all = rounds(events); assert.deepEqual(all.map((r) => [r.review, r["hidden-tests"], r.ran]), [["pass", "fail", undefined], ["pass", "fail", undefined]]);
    assert.ok(!events.some((e) => e.key.startsWith("build@1#1/app/3")));
  } finally { await l.close(); }
});
