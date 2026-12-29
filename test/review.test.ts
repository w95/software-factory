import test from "node:test";
import assert from "node:assert/strict";
import { weakened } from "../src/runner/checks.ts";
import { readFindings, stops } from "../src/runner/review.ts";
import { table } from "../src/review-bench.ts";
import { ADMIN, lab, yes } from "./lab.ts";
import type { GateRef } from "../src/engine/types.ts";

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
