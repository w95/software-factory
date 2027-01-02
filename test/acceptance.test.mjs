import "./tidy.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadContract } from "../src/quality/contract.mjs";
import { checkBaseUrl, publicReport, runAcceptance, waitForVersion } from "../src/quality/accept.mjs";
import { compare, fill, validateScenario, valueAt } from "../src/quality/scenario.mjs";
import { startApp, TOKEN } from "./app.mjs";

const root = path.resolve(import.meta.dirname, "../examples");
const env = { ACCEPTANCE_USER_TOKEN: TOKEN, POSTHOG_API_KEY: "never" };
const SHA = "a".repeat(40);
const run = async (app) => runAcceptance({ root, contract: loadContract(root, "shared-notes"), baseUrl: app.url, allowedHosts: ["127.0.0.1"], env });

test("a correct app passes; the manual criterion stays for a person", async (t) => {
  const app = await startApp(); t.after(app.close);
  const r = publicReport(await run(app));
  assert.equal(r.passed, true); assert.equal(r.met, 3); assert.deepEqual(r.manual, ["AC-4"]);
});
test("a leak that visible tests would miss is caught", async (t) => {
  const app = await startApp({ mode: "leaky" }); t.after(app.close);
  assert.deepEqual(publicReport(await run(app)).unmet, ["AC-3"]);
});
test("hard-coded answers are caught, because each run uses new values", async (t) => {
  const app = await startApp({ mode: "hardcoded" }); t.after(app.close);
  assert.deepEqual(publicReport(await run(app)).unmet, ["AC-1"]);
});
test("the public report never reveals the tests", async (t) => {
  const app = await startApp({ mode: "leaky" }); t.after(app.close);
  const shown = JSON.stringify(publicReport(await run(app)));
  for (const secret of ["/s/", "/notes/", "POST", "404", "403", "not_found", "S-3", "stranger", TOKEN]) assert.ok(!shown.includes(secret), `leaked ${secret}`);
});
test("only a preview running the exact commit is tested", async (t) => {
  const app = await startApp({ sha: "b".repeat(40) }); t.after(app.close);
  const wait = (ms) => waitForVersion({ baseUrl: app.url, allowedHosts: ["127.0.0.1"], versionPath: "/version", sha: SHA, deadline: Date.now() + ms, pollMs: 20 });
  assert.equal(await wait(80), false);
  setTimeout(() => { app.state.sha = SHA; }, 60);
  assert.equal(await wait(2000), true);
});
test("the preview address is restricted", () => {
  const hosts = ["*.preview.acme.com"];
  assert.equal(checkBaseUrl("https://pr-1.preview.acme.com/x", hosts), "https://pr-1.preview.acme.com");
  for (const bad of ["http://pr-1.preview.acme.com", "https://preview.acme.com", "https://evilpreview.acme.com", "https://pr.preview.acme.com.evil.test", "https://u:p@a.preview.acme.com", "file:///etc/passwd", "nonsense"]) assert.throws(() => checkBaseUrl(bad, hosts), undefined, bad);
});
test("redirects are reported, not followed", async (t) => {
  const app = await startApp(); t.after(app.close);
  const dir = mkdtempSync(path.join(tmpdir(), "factory-")); cpSync(root, dir, { recursive: true });
  writeFileSync(path.join(dir, "scenarios/shared-notes/s1-create-and-read.yaml"), "id: S-1\ntitle: r\ncovers: [AC-1]\nsteps:\n  - request: { path: /away }\n    expect: { status: 200 }\n");
  const r = await runAcceptance({ root: dir, contract: loadContract(dir, "shared-notes"), baseUrl: app.url, allowedHosts: ["127.0.0.1"], env });
  assert.match(r.results.find((x) => x.id === "S-1").detail, /status 302/);
});
test("only ACCEPTANCE_ values reach a scenario", async (t) => {
  const app = await startApp(); t.after(app.close);
  const dir = mkdtempSync(path.join(tmpdir(), "factory-")); cpSync(root, dir, { recursive: true });
  const f = path.join(dir, "scenarios/shared-notes/s1-create-and-read.yaml");
  writeFileSync(f, readFileSync(f, "utf8").replaceAll("ACCEPTANCE_USER_TOKEN", "POSTHOG_API_KEY"));
  await assert.rejects(runAcceptance({ root: dir, contract: loadContract(dir, "shared-notes"), baseUrl: app.url, allowedHosts: ["127.0.0.1"], env }), /Unknown value/);
});
test("misspelled checks are errors, not silent passes", () => {
  const s = (expect) => validateScenario({ id: "S-1", title: "t", covers: ["AC-1"], steps: [{ request: { path: "/" }, expect }] });
  assert.deepEqual(s({ status: 200 }), []);
  assert.ok(s({ status: 200, jsn: {} }).length); assert.ok(s({}).length); assert.ok(s({ status: 200, json: { a: { equls: 1 } } }).length);
  assert.ok(s({ status: 200, json: { a: {} } }).length);
});
test("matchers", () => {
  assert.equal(valueAt({ a: [{ b: 1 }] }, "a.0.b"), 1); assert.equal(valueAt({}, "constructor"), undefined);
  assert.ok(compare([1, 2], { contains: 2, length: 2 })); assert.ok(!compare("5", { min: 1 })); assert.ok(compare(undefined, { exists: false }));
  assert.throws(() => fill("{{nope}}", {}));
});
