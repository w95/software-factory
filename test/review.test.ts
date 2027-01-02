import "./tidy.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { weakened } from "../src/runner/checks.ts";
import { openOf, readFindings, reviewCheck, stops, type Case } from "../src/runner/review.ts";
import { table } from "../src/review-bench.ts";
import { ADMIN, lab, yes } from "./lab.ts";
import { AgentError, AskPerson, Fault, type Body, type GateInput, type GateRef } from "../src/engine/types.ts";

const patch = (file: string, lines: string[], head = "") => `diff --git a/${file} b/${file}\n${head}--- a/${file}\n+++ b/${file}\n@@ -1,9 +1,9 @@\n${lines.join("\n")}\n`;
test("tests that are gone, switched off or changed are noticed, and new or moved tests are not", () => {
  const py = "app/tests/test_tags.py";
  assert.deepEqual(weakened(patch(py, ["+    def test_new(self):", "+        self.assertEqual(1, 1)", " x"])), []);
  assert.match(weakened(patch(py, ["-    def test_old(self):", "-        self.assertEqual(a, 1)"])).join(), /one test is gone or renamed: test_old.*one expectation is changed or gone in app\/tests\/test_tags\.py/);
  assert.match(weakened(patch(py, ["+    @unittest.skip('later')", "     def test_old(self):"])).join(), /one place switches tests off/);
  assert.match(weakened(patch(py, ["-        self.assertEqual(total, 5)", "+        self.assertTrue(True)"])).join(), /one expectation is changed/);
  const moved = ["def test_a(self):", "    self.assertEqual(a, 1)"]; assert.deepEqual(weakened(patch(py, moved.map((l) => `-    ${l}`)) + patch("app/tests/test_other.py", moved.map((l) => `+    ${l}`))), []);
  assert.match(weakened(patch("web/a.test.ts", ["-test(\"adds\", () => {", "+test.skip(\"adds\", () => {"])).join(), /switches tests off/);
  assert.match(weakened(patch("x/a_test.go", ["-func TestSum(t *testing.T) {"], "deleted file mode 100644\n")).join(), /TestSum/);
  assert.deepEqual(weakened(patch("src/a.py", ["-    assert ready", "-def test_connection():"])), [], "only files with tests count");
});
test("the answer of a reviewer is not trusted", () => {
  assert.throws(() => readFindings({}), /did not write a list/); assert.throws(() => readFindings(null), /did not write a list/);
  const [a, b] = readFindings({ findings: [{ title: "x".repeat(900), kind: "serious", line: "3", test: { path: "t.py", proof: "p" } }, null, { title: "" }, { title: "b", kind: "request", test: { path: "t.py", proof: "p", control: "c" } }] });
  assert.equal(a!.title.length, 200); assert.equal(a!.kind, "other"); assert.equal(a!.line, 0); assert.equal(a!.test, null); assert.equal(b!.test!.control, "c");
  assert.equal(readFindings({ findings: Array.from({ length: 50 }, () => ({ title: "x" })) }).length, 8);
});
test("a proven problem stops the work unless it is rare, and rare never excuses broken things or the data of others", () => {
  const f = (kind: string, impact?: string) => readFindings({ findings: [{ title: "x", kind, impact }] })[0]!, yes = { proved: true, how: "", failed: [] as string[] } as const;
  assert.deepEqual([stops(f("request"), yes), stops(f("request", "rare"), yes), stops(f("request", "RARE!"), yes), stops(f("security", "rare"), yes), stops(f("regression", "rare"), yes), stops(f("request", "normal"), { proved: false, why: "" })], [true, false, true, true, true, false]);
});
test("models are compared by what their tests showed", () => {
  const s = { detail: "", remarks: ["r"], cost_usd: 0.1, seconds: 60 };
  assert.match(table([{ ...s, model: "m", id: "a", mistake: "x", result: "found" }, { ...s, model: "m", id: "b", mistake: "x", result: "missed" }, { ...s, model: "m", id: "c", mistake: null, result: "false alarm" }, { ...s, model: "m", id: "d", mistake: null, result: "failed" }]), /m +1 of 2 +0 +1 of 1 +4 +1 +\$0\.100 +60 s/);
});

const gate = (id: string, level: GateRef["level"] = "block"): GateRef => ({ id, check: id, run: null, level, wait_minutes: 1, watch: false, ...(id === "review" ? { role: "builder" } : {}) });
test("a review is paid once, waits for the tests, and never blocks when it could not happen", { skip: ADMIN ? false : "set DATABASE_URL to run this", timeout: 120_000 }, async () => {
  const plan = { phases: [{ name: "All", changes: [{ component: "app", task: "Do it" }] }] }, l = await lab({ script: { plan, fail: ["build/app"], cost: 0.1 } });
  try {
    await l.start("fix", "notes", "", (d) => { d.stages.build!.gates.push(gate("soft"), gate("review")); }); l.boot();
    const s = await l.drive(yes); assert.equal(s.state, "finished");
    const all = await l.store.events("run"), looks = all.filter((e) => e.type === "gates.finished" && e.data.stage === "build").map((e) => Object.fromEntries((e.data.results as any[]).map((r) => [r.id, r])));
    assert.equal(looks.length, 2); assert.equal(looks[0]!.review.outcome, "skipped"); assert.equal(looks[1]!.review.outcome, "pass"); assert.deepEqual([looks[1]!.soft.outcome, looks[1]!.soft.level], ["fail", "warn"]);
    const agents = all.filter((e) => e.type === "agent.finished").length; assert.equal(s.cost_usd, Math.round((agents * 0.1 + 0.25) * 100) / 100); assert.ok(Math.abs((await l.store.spent("run")).usd - s.cost_usd) < 0.001);
    assert.ok(!all.some((e) => e.type === "gate.failed" && e.data.gate === "review"), "a skipped review is not a failure");
  } finally { await l.close(); }
});
test("a review that was put off costs nothing, and one that a crash cut off is asked for under the same key", async () => {
  const kept = new Map<string, unknown>(), asked: string[] = [];
  const parts = { home: { recall: (k: string) => kept.get(k) ?? null, remember: (k: string, v: unknown) => kept.set(k, v), save: (_: string, name: string) => ({ name, path: name, sha256: "" }) } } as any;
  const check = reviewCheck(parts, { work: async (i) => { asked.push(i.key); return { body: { findings: [], finished: true, read: ["a.py"], cut: "" }, cost_usd: 0.2 }; } });
  const at = (attempt: number, failed: string[]) => ({ failed, key: `run/build@1#1/app/${attempt}/review`, component: "app", artifact: { type: "change", hash: "h", body: { base: "b", patch: patch("a.py", ["+x"]) } }, product: { components: { app: { commands: {}, path: "." } } }, feature: { title: "Share" }, earlier: {}, task: "Do it", allow_hosts: [], reviewer: { id: "reviewer", settings: { model: "m", harness: "claude-code", tools: [], budget_usd: 1, minutes: 1, text: "" } } }) as unknown as GateInput;
  assert.equal((await check(at(2, ["hidden-tests"]))).skipped, true); assert.equal(asked.length, 0);
  // Killed after the answer and before the log had it: the runner finds the finished work by its key and does not pay again.
  const first = await check(at(3, [])), again = await check(at(3, [])); assert.deepEqual([first.pass, first.cost_usd, again.cost_usd], [true, 0.2, 0.2]); assert.equal(asked.length, 2); assert.equal(new Set(asked).size, 1);
});

const change = patch("src/a.py", ["+x"]) + patch("src/b.py", ["+y"]) + patch("docs/c.md", ["-z"], "deleted file mode 100644\n");
test("what a review did not cover comes from the change, and the reviewer's word only says what it read", () => {
  const of = (body: Body, path = ".") => openOf(body, { patch: change, component: "app", product: { components: { app: { path } } } } as unknown as Case).text, all = ["src/a.py", "src/b.py", "docs/c.md"];
  assert.equal(of({ finished: true, read: all }), ""); assert.equal(of({ finished: true, read: ["/work/app/src/a.py", "./src/b.py", " docs/c.md"] }), "");
  assert.match(of({ finished: true, read: ["src/a.py", "made/up.py"] }), /left changed files out\. By its own word it read 1 of 2 changed files: src\/a\.py\. Not read: src\/b\.py\.$/); assert.doesNotMatch(of({ finished: true, read: ["made/up.py"] }), /made/);
  for (const finished of [false, "true", undefined, 1]) assert.match(of({ finished, read: all } as Body), /did not say that it was done\. .*None is left/);
  assert.match(of({ finished: true, read: all, cut: "the budget is used up" }), /^the budget is used up\. /, "a review that was cut off is never a whole one"); assert.match(of({ cut: "the agent did not finish in 15 minutes" }), /^the reviewer used up its own 15 minutes\. /); assert.match(of({ finished: true, read: "src/a.py" }), /read 0 of 2/);
  assert.equal(of({ finished: true, read: ["a.py", "b.py", "docs/c.md"] }, "src"), "", "paths from the folder of the component");
});
test("a review that was cut off is a warning, is asked for again with the next attempt, and never becomes a finished one", async () => {
  const kept = new Map<string, any>(), asked: string[] = [], answers: Body[] = [];
  const parts = { home: { recall: (k: string) => kept.get(k) ?? null, remember: (k: string, v: unknown) => kept.set(k, v), save: (_: string, name: string) => ({ name, path: name, sha256: "" }) } } as any, done = new Map<string, Body>();
  // Like the runner: the same key gives the same answer, without paying again.
  const check = reviewCheck(parts, { work: async (i) => { if (!done.has(i.key)) { asked.push(i.key); done.set(i.key, answers.shift()!); } return { body: done.get(i.key)!, cost_usd: 0.2 }; } });
  const at = (n: number) => check({ failed: [], key: `run/build@1#1/app/${n}/review`, component: "app", artifact: { type: "change", hash: "h", body: { base: "b", patch: change } }, product: { components: { app: { commands: {}, path: "." } } }, feature: { title: "Share" }, earlier: {}, task: "Do it", allow_hosts: [], reviewer: { id: "reviewer", settings: { model: "m", harness: "claude-code", tools: [], budget_usd: 1, minutes: 1, text: "" } } } as unknown as GateInput);
  const cut = "the budget of $1 for one attempt is used up";
  answers.push({ findings: [{ title: "Odd", kind: "other" }], finished: false, read: ["src/a.py"], cut }, { findings: [], finished: false, read: [], cut }, { findings: [], finished: true, read: ["src/a.py", "src/b.py", "docs/c.md"], cut: "" });
  const first = await at(1), again = await at(1); assert.deepEqual([first.pass, first.warn, first.cost_usd], [false, true, 0.2]); assert.deepEqual(again, first, "after a crash it is still unfinished, and the same money"); assert.equal(asked.length, 1);
  assert.match(first.detail!, /^The independent review is not finished: the reviewer used up its own budget of \$1\. By its own word.*Not read: src\/b\.py\. So far: One remark, nothing proven\. Texts and styles that it did not read: docs\/c\.md\.$/); assert.equal(first.remarks!.length, 1);
  const nothing = await at(2); assert.equal(nothing.warn, true); assert.match(nothing.detail!, /^The independent review brought no result: it was started, but the reviewer used up its own budget of \$1, and it had saved nothing that can be used$/, "nothing usable was saved"); assert.equal(nothing.cost_usd, 0.2);
  const whole = await at(3); assert.equal(whole.pass, true, whole.detail); assert.equal(asked.length, 3); assert.equal(new Set(asked).size, 3);
  const later = await at(4); assert.deepEqual([later.pass, later.cost_usd], [true, 0], "a whole review counts for the same change, and is paid once");
});
test("a reviewer that cannot start yet is waited for, and in the end it holds nobody up", async () => {
  const kept = new Map<string, unknown>(), asked: string[] = []; let fails: Error | null = new Fault("no sandbox");
  const parts = { home: { recall: (k: string) => kept.get(k) ?? null, remember: (k: string, v: unknown) => kept.set(k, v), save: (_: string, name: string) => ({ name, path: name, sha256: "" }) } } as any;
  const check = reviewCheck(parts, { work: async (i) => { asked.push(i.key); if (fails) throw fails; return { body: { findings: [], finished: true, read: ["src/a.py", "src/b.py", "docs/c.md"], cut: "" }, cost_usd: 0.2 }; } });
  const at = (last?: boolean) => check({ failed: [], ...(last ? { last } : {}), key: "run/build@1#1/app/1/review", component: "app", artifact: { type: "change", hash: "h", body: { base: "b", patch: change } }, product: { components: { app: { commands: {}, path: "." } } }, feature: { title: "Share" }, earlier: {}, task: "Do it", allow_hosts: [], reviewer: { id: "reviewer", settings: { model: "m", harness: "claude-code", tools: [], budget_usd: 1, minutes: 1, text: "" } } } as unknown as GateInput);
  await assert.rejects(at(), Fault); await assert.rejects(at(), /no sandbox/); assert.equal(new Set(asked).size, 1, "the same reviewer");
  const end = await at(true); assert.deepEqual([end.pass, end.warn], [false, true]); assert.match(end.detail!, /^The independent review did not happen: no sandbox$/);
  for (const e of [new AskPerson("no price"), new AgentError("the sandbox did not answer in time", 0.3, [], "lost")]) { kept.clear(); fails = e; const r = await at(); assert.equal(r.warn, true); assert.match(r.detail!, /did not happen/); }
  kept.clear(); fails = null; assert.equal((await at()).pass, true);
});
test("a reviewer that a person stopped is paid once, and its findings are kept but not tried", async () => {
  const kept = new Map<string, unknown>(); let on = false, closed = 0;
  const parts = { home: { recall: (k: string) => kept.get(k) ?? null, remember: (k: string, v: unknown) => kept.set(k, v), save: (_: string, name: string) => ({ name, path: name, sha256: "" }) }, sandboxes: { find: async () => ({ close: async () => { closed++; } }), create: async () => { throw new Error("no proof is run"); } } } as any;
  const check = reviewCheck(parts, { work: async (i) => { assert.equal(await i.stopped!(), false, "the reviewer can ask too"); on = true; return { body: { findings: [{ title: "Odd", kind: "security", test: { path: "t.py", proof: "p", control: "c" } }], read: ["a.py"], cut: "a person stopped the run" }, cost_usd: 0.2 }; } });
  const r = await check({ failed: [], stopped: async () => on, key: "run/build@1#1/app/1/review", component: "app", artifact: { type: "change", hash: "h", body: { base: "b", patch: patch("a.py", ["+x"]) } }, product: { components: { app: { commands: { proof: "t {file}" }, path: "." } } }, feature: { title: "Share" }, earlier: {}, task: "Do it", allow_hosts: [], reviewer: { id: "reviewer", settings: { model: "m", harness: "claude-code", tools: [], budget_usd: 1, minutes: 1, text: "" } } } as unknown as GateInput);
  assert.deepEqual([r.pass, r.warn, r.cost_usd, closed], [false, true, 0.2, 2], "also the sandbox for the old proofs"); assert.match(r.detail!, /^The independent review is not finished: a person stopped the run/); assert.match(r.remarks![0]!.text, /Not proven: a person stopped the run/);
});
