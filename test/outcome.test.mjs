import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { featureFromDescription, loadContract, validateContract } from "../src/contract.mjs";
import { recommend, reviewFeature, reviewState } from "../src/outcome.mjs";
import { fillQuery, posthogClient } from "../src/posthog.mjs";
import { outcomeRun } from "../src/superplane/outcome.mjs";
import { fakeSdk } from "./app.mjs";

const examples = path.resolve(import.meta.dirname, "../examples");
const base = loadContract(examples, "shared-notes");
const live = { ...base, status: "live", released_at: "2026-12-01" };
const ok = [{ name: "errors", max: 0.02, value: 0.01 }];
const rec = (value, sample = 500, guardrails = ok, c = live) => recommend(c, { metric: { value, sample }, guardrails }).result;

test("recommendations follow the numbers", () => {
  assert.equal(rec(0.15), "keep"); assert.equal(rec(0.2), "keep"); assert.equal(rec(0.11), "change");
  assert.equal(rec(0.085), "remove"); assert.equal(rec(0.05), "remove");
  assert.equal(rec(0.2, 299), "inconclusive"); assert.equal(rec(null, 0), "inconclusive");
  assert.equal(rec(0.2, 500, [{ name: "e", max: 0.02, value: 0.03 }]), "remove");
  assert.equal(rec(0.2, 500, [{ name: "e", max: 0.02, value: null }]), "inconclusive");
});
test("goals that should fall work the same way", () => {
  const c = structuredClone(live); Object.assign(c.outcome.metric, { baseline: 10, target: 5 });
  assert.equal(rec(4, 500, ok, c), "keep"); assert.equal(rec(7, 500, ok, c), "change"); assert.equal(rec(11, 500, ok, c), "remove");
});
test("a feature is reviewed only when live, due and undecided", () => {
  assert.equal(reviewState(live, "2026-12-14").due, false); assert.equal(reviewState(live, "2026-12-15").due, true);
  assert.equal(reviewState(base, "2027-01-01").due, false);
  assert.equal(reviewState({ ...live, decision: { result: "keep", on: "2026-12-16", by: "E" } }, "2027-01-01").due, false);
});
test("queries accept dates and nothing else", async () => {
  assert.equal(fillQuery("a {{released_at}}", { released_at: "2026-12-01" }), "a '2026-12-01'");
  assert.throws(() => fillQuery("{{x}}", {})); assert.throws(() => fillQuery("{{d}}", { d: "2026-02-31" })); assert.throws(() => fillQuery("{{d}}", { d: "' OR 1" }));
  const seen = [];
  await reviewFeature(live, { today: "2026-12-20", query: async (q) => { seen.push(q); return { value: 0.01, sample: 999 }; } });
  assert.equal(seen.length, 2); assert.match(seen[0], /toDate\('2026-12-01'\).*toDate\('2026-12-15'\)/s);
});
test("PostHog request and reply", async () => {
  let sent;
  const reply = (results, status = 200) => async (url, init) => { sent = { url, init }; return new Response(JSON.stringify({ results }), { status }); };
  const make = (f) => posthogClient({ host: "https://eu.posthog.com/", projectId: "42", apiKey: "k", fetchImpl: f });
  assert.deepEqual(await make(reply([["0.12", 500]]))("SELECT 1", "n"), { value: 0.12, sample: 500 });
  assert.equal(sent.url, "https://eu.posthog.com/api/projects/42/query/");
  assert.deepEqual(JSON.parse(sent.init.body), { query: { kind: "HogQLQuery", query: "SELECT 1" }, name: "n" });
  assert.deepEqual(await make(reply([[null, 0]]))("q", "n"), { value: null, sample: 0 });
  await assert.rejects(make(reply([]))("q", "n"), /exactly one row/); await assert.rejects(make(reply([], 429))("q", "n"), /429/);
});
test("the daily run opens one task per due feature and survives a broken one", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "factory-")); cpSync(examples, dir, { recursive: true });
  const f = path.join(dir, "features/shared-notes.yaml");
  writeFileSync(f, readFileSync(f, "utf8").replace("status: building", "status: live\nreleased_at: 2026-12-01"));
  writeFileSync(path.join(dir, "features/broken.yaml"), "id: broken\n");
  const query = async (q) => (q.includes("exception") ? { value: 0.01, sample: 9000 } : { value: 0.11, sample: 800 });
  const sdk = fakeSdk({});
  await assert.rejects(outcomeRun({ sdk, root: dir, env: {}, today: "2026-12-20", log: () => {}, query }), /broken/);
  assert.equal(sdk.calls.tasks.length, 1);
  const [task] = sdk.calls.tasks;
  assert.match(task.description, /Recommendation: change/); assert.match(task.description, /43% of the way/);
  assert.equal(featureFromDescription(task.description), "none");
  const again = fakeSdk({ existing: [task.origin] });
  await outcomeRun({ sdk: again, root: dir, env: {}, today: "2026-12-21", log: () => {}, query }).catch(() => {});
  assert.equal(again.calls.tasks.length, 0);
});
test("contracts are checked strictly", () => {
  assert.deepEqual(validateContract(base, "shared-notes"), []);
  const bad = (f) => { const c = structuredClone(base); f(c); return validateContract(c, "shared-notes"); };
  assert.ok(bad((c) => { c.acceptence = []; }).length); assert.ok(bad((c) => { delete c.outcome; }).length);
  assert.ok(bad((c) => { c.status = "live"; }).length); assert.ok(bad((c) => { c.outcome.metric.target = 0.08; }).length);
  assert.ok(bad((c) => { c.outcome.guardrails[0].min = 1; }).length); assert.ok(bad((c) => { c.acceptance.push(c.acceptance[0]); }).length);
});
test("feature line parsing", () => {
  assert.equal(featureFromDescription("x\n- **Factory-Feature: a-b**\n"), "a-b"); assert.equal(featureFromDescription(""), null);
  assert.equal(featureFromDescription("see Factory-Feature: a"), null);
});
