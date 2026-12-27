import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadContract } from "../src/contract.mjs";
import { checkBaseUrl, publicReport, runAcceptance } from "../src/accept.mjs";
import { compare, fill, validateScenario, valueAt } from "../src/scenario.mjs";
import { acceptanceRun } from "../src/superplane/acceptance.mjs";
import { startApp, fakeSdk, TOKEN } from "./app.mjs";

const root = path.resolve(import.meta.dirname, "../examples");
const env = { ACCEPTANCE_USER_TOKEN: TOKEN, POSTHOG_API_KEY: "never" };
const SHA = "a".repeat(40);
const pr = { id: "p", repository: "acme/notes", number: 7, url: "", title: "", state: "open", head_sha: SHA };
const quiet = { log: () => {}, pollMs: 20, env, root };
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
test("nothing shared with the agent reveals the tests", async (t) => {
  const app = await startApp({ mode: "leaky" }); t.after(app.close);
  const logs = [];
  const sdk = fakeSdk({ description: "Factory-Feature: shared-notes", prs: [pr], url: app.url });
  await acceptanceRun({ sdk, ...quiet, log: (l) => logs.push(l) });
  const shown = JSON.stringify([logs, sdk.calls]);
  for (const secret of ["/s/", "/notes/", "POST", "404", "403", "not_found", "S-3", "stranger", TOKEN]) assert.ok(!shown.includes(secret), `leaked ${secret}`);
});
test("SuperPlane run: failure blocks the exact commit, success clears it", async (t) => {
  const bad = await startApp({ mode: "leaky" }), good = await startApp(); t.after(bad.close); t.after(good.close);
  for (const [app, state, level] of [[bad, "failure", "critical"], [good, "success", "caution"]]) {
    const sdk = fakeSdk({ description: "Do it\n\nFactory-Feature: shared-notes\n", prs: [pr], url: app.url });
    await acceptanceRun({ sdk, ...quiet });
    assert.deepEqual(sdk.calls.statuses.map((s) => s.state), ["pending", state]);
    assert.ok(sdk.calls.statuses.every((s) => s.sha === SHA && s.context === "factory/acceptance"));
    assert.equal(sdk.calls.checks[0].level, level);
  }
});
test("SuperPlane run: every way of not testing ends without a green status", async (t) => {
  const app = await startApp({ sha: "b".repeat(40) }); t.after(app.close);
  const cases = {
    "stale preview": { description: "Factory-Feature: shared-notes", prs: [pr], url: app.url },
    "no preview": { description: "Factory-Feature: shared-notes", prs: [pr] },
    "no feature line": { description: "just do it", prs: [pr], url: app.url },
    "wrong repository": { description: "Factory-Feature: shared-notes", prs: [{ ...pr, repository: "acme/other" }], url: app.url },
    "unknown feature": { description: "Factory-Feature: nope", prs: [pr], url: app.url, throws: true },
    "fake server": { description: "Factory-Feature: shared-notes", prs: [pr], url: "https://evil.test", throws: true },
    "two features": { description: "Factory-Feature: shared-notes\nFactory-Feature: other", prs: [pr], url: app.url, throws: true },
  };
  for (const [name, { throws, ...c }] of Object.entries(cases)) {
    const sdk = fakeSdk(c);
    if (throws) await assert.rejects(acceptanceRun({ sdk, ...quiet }), /could not run/, name);
    else await acceptanceRun({ sdk, ...quiet });
    const last = sdk.calls.statuses.at(-1);
    assert.ok(last && ["failure", "error"].includes(last.state), `${name}: ${last?.state}`);
  }
});
test("a preview that catches up with the commit is tested", async (t) => {
  const app = await startApp({ sha: "b".repeat(40) }); t.after(app.close);
  setTimeout(() => { app.state.sha = SHA; }, 100);
  const sdk = fakeSdk({ description: "Factory-Feature: shared-notes", prs: [pr], url: app.url });
  assert.equal((await acceptanceRun({ sdk, ...quiet })).state, "success");
});
test("work without a contract is allowed only when a person says so", async () => {
  const sdk = fakeSdk({ description: "Fix typo\nFactory-Feature: none", prs: [pr] });
  assert.equal((await acceptanceRun({ sdk, ...quiet })).state, "success");
  assert.equal(sdk.calls.checks[0].level, "caution");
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
