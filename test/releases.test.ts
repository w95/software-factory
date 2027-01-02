// Putting a change live and going back.
import "./tidy.ts";
import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { good, it, scenario, TOKEN, until } from "./release-lab.ts";
import { statusOf } from "../src/engine/status.ts";
import type { Event } from "../src/engine/store.ts";
import { messageOf } from "../src/messages/messages.ts";
import { liveOf, runOf } from "../src/web/live.ts";
import { viewOf } from "../src/web/view.ts";
import type { LiveRule } from "../src/engine/types.ts";
import { touchesData } from "../src/releases/data.ts";

// Each case has its own database, engine and pretend GitHub, so a few can run at the same time.
describe("putting a change live", { concurrency: 3 }, () => {
it("a good change goes live by itself, is tested there, and the next one replaces it", {}, async (w) => {
  const first = await good(w), main = w.hub.ref("main");
  assert.equal(first, main); assert.deepEqual(await w.rows(), ["run live"]);
  assert.deepEqual(w.hub.deployments.map((d) => [d.sha, d.task, d.environment, d.payload.factory]), [[main, "deploy", "production", "run/live@1#1/1/app/deploy"]]);
  const gates = (await w.events("gates.finished")).at(-1).results; assert.deepEqual(gates.map((g: any) => [g.id, g.outcome]), [["live-version", "pass"], ["live-tests", "pass"]]);
  assert.match(gates[1].detail, /1 of 1 hidden tests passed on the live product/); assert.ok(w.site.seen.includes(`Token ${TOKEN}`));
  await w.next("b", "two"); assert.equal((await w.drive({}, "b")).state, "finished");
  assert.deepEqual(await w.rows(), ["run replaced", "b live"]); assert.equal((await w.l.store.releases())[0]!.previous, first); assert.equal(w.site.commit, w.hub.ref("main"));
});
it("a broken change is taken back by itself, and nothing secret or hidden gets out", {}, async (w) => {
  const first = await good(w); await w.next("b", "broken");
  const s = await w.drive({}, "b", "rolled back");
  assert.equal(w.site.commit, first); assert.notEqual(w.hub.ref("main"), first); assert.deepEqual(w.hub.deployments.map((d) => d.task), ["deploy", "deploy", "rollback"]); assert.equal(w.hub.deployments[2].sha, first);
  assert.deepEqual(await w.rows(), ["run live", "b rolled_back"]);
  assert.match(s.waiting[0]!.reason, /went back to the version from before[\s\S]*AC-1: Somebody who opens the page is greeted/); assert.doesNotMatch(s.waiting[0]!.reason, /S-1|Secret greeting|\/greet|status 500/); assert.deepEqual(s.waiting[0]!.allowed, ["retry", "stop"]);
  const log = JSON.stringify(await w.l.store.events("b")), test = (await w.events("gates.finished", "b")).at(-1).results[1], file = readFileSync(path.join(w.l.dir, "home", test.evidence[0].path), "utf8");
  assert.match(test.remarks[0].text, /Failed twice on the live product at step 1: status 500/); assert.ok(file.includes("/greet"));
  for (const t of [log, file, w.l.errors()]) assert.ok(!t.includes(TOKEN) && !t.includes(encodeURIComponent(TOKEN)));
  assert.ok(!w.l.calls().some((c) => /\/greet|Secret greeting/.test(JSON.stringify(c))), "the agent never hears of the test");
  assert.equal((await w.drive({ "rolled back": "stop" }, "b")).state, "stopped");
  // The next change brings the broken one along, because it is still on the main branch.
  await w.next("c", "three"); const ask = await w.drive({}, "c", "release");
  assert.match(ask.waiting[0]!.reason, /also brings the change of b \([0-9a-f]{12}\), which is not live. It was taken back/); assert.equal(w.hub.deployments.length, 3, "nothing is asked for before the answer");
  assert.equal((await w.drive({ release: "stop" }, "c")).state, "stopped"); assert.deepEqual(await w.rows(), ["run live", "b rolled_back", "c dropped"]); assert.equal(w.site.commit, first);
});
it("after going back, a person can try the same change again, as a new deployment", { pipeline: ["ok", "lie", "ok", "ok"] }, async (w) => {
  const first = await good(w); await w.next("b", "two");
  assert.equal((await w.drive({ "rolled back": "retry" }, "b")).state, "finished");
  assert.deepEqual(await w.rows(), ["run live", "b rolled_back", "b live"].map((x) => x === "run live" ? "run replaced" : x)); assert.notEqual(w.site.commit, first);
  assert.deepEqual(w.hub.deployments.map((d) => d.payload.factory), ["run/live@1#1/1/app/deploy", "b/live@1#1/1/app/deploy", "b/live@1#1/1/app/rollback/1", "b/live@1#1/2/app/deploy"]);
  assert.match((await w.events("gate.failed", "b"))[0].detail, /does not run [0-9a-f]{12} after 1 minute: it answers with version [0-9a-f]{12} and not with/);
});
it("a pipeline that never ends counts as failed, and the version from before is asked for again", { pipeline: ["ok", "hang"] }, async (w) => {
  const first = await good(w); await w.next("b", "two"); await w.drive({}, "b", "rolled back");
  assert.equal(w.site.commit, first); assert.deepEqual(w.hub.deployments.map((d) => d.task), ["deploy", "deploy", "rollback"]);
  assert.match((await w.events("gate.failed", "b"))[0].detail, /is still putting/);
});
it("a pipeline that gives up while the old version still answers needs no way back", { pipeline: ["ok", "fail"] }, async (w) => {
  const first = await good(w); await w.next("b", "two"); const s = await w.drive({}, "b", "rolled back");
  assert.equal(w.site.commit, first); assert.deepEqual(w.hub.deployments.map((d) => d.task), ["deploy", "deploy"]); assert.match(s.waiting[0]!.reason, /never went live[\s\S]*the image could not be built/);
  assert.deepEqual(await w.rows(), ["run live", "b rolled_back"]);
});
it("when going back fails, a person is told loudly, and can try it again", { pipeline: ["ok", "break and fail", "fail"] }, async (w) => {
  const first = await good(w); await w.next("b", "two"); const s = await w.drive({}, "b", "rollback failed");
  assert.match(s.waiting[0]!.reason, /^GOING BACK FAILED. The product may be down[\s\S]*does not say which version runs: \/health answers with 502/); assert.deepEqual(await w.rows(), ["run live", "b held"]);
  assert.equal((await w.drive({ "rollback failed": "rollback", "rolled back": "stop" }, "b")).state, "stopped"); assert.equal(w.site.commit, first); assert.equal(w.site.up, true);
  assert.deepEqual(w.hub.deployments.map((d) => d.task), ["deploy", "deploy", "rollback", "rollback"]); assert.deepEqual(await w.rows(), ["run live", "b rolled_back"]);
});
it("the first release has nothing to go back to, so a person decides", { first: "broken" }, async (w) => {
  const s = await w.drive({}, "run", "release failed");
  assert.match(s.waiting[0]!.reason, /no earlier version that was proven live/); assert.deepEqual(s.waiting[0]!.allowed, ["retry", "stop"]); assert.deepEqual(await w.rows(), ["run held"]);
  assert.equal((await w.drive({ "release failed": "stop" })).state, "stopped"); assert.deepEqual(await w.rows(), ["run failed"]); assert.equal(w.hub.deployments.length, 1);
});
it("a change of stored data is never taken back without a person", { live: { data: ["src/**"] } }, async (w) => {
  const first = await good(w); await w.next("b", "broken"); const s = await w.drive({}, "b", "release failed");
  assert.match(s.waiting[0]!.reason, /changes stored data \(src\/app.js\)/); assert.deepEqual(s.waiting[0]!.allowed, ["rollback", "retry", "stop"]); assert.notEqual(w.site.commit, first); assert.equal(w.hub.deployments.length, 2);
  assert.equal((await w.drive({ "release failed": "rollback", "rolled back": "stop" }, "b")).state, "stopped"); assert.equal(w.site.commit, first);
});
it("one run at a time changes what is live, and an older change does not go backwards", { settings: { minuteMs: 20_000 }, pipeline: ["ok", "hang"] }, async (w) => {
  await good(w); await w.next("b", "two"); const b = w.drive({}, "b", "release failed").catch(() => null);
  await until(w, "b deploys", () => w.hub.deployments.length === 2); await w.next("c", "three");
  const c = w.drive({}, "c"); await until(w, "c waits", async () => (await w.events("release.waiting", "c")).some((e) => /^b is changing what is live/.test(e.detail))); assert.equal(w.hub.deployments.length, 2);
  // The pipeline of b was only slow.
  const d = w.hub.deployments[1]; w.site.commit = d.sha; d.statuses.push({ id: 9999, state: "success" });
  assert.equal((await c).state, "finished"); await b; assert.equal(w.site.commit, w.hub.ref("main")); assert.deepEqual(await w.rows(), ["run replaced", "b replaced", "c live"]);
});
it("a change that is live already with a newer one is tested and not deployed again", {}, async (w) => {
  await good(w); const { pool } = w.l.store;
  // The release of a run that has not ended holds the place while b is merged.
  await w.next("c", "three"); await pool.query("INSERT INTO factory.releases (id, run, artifact, product, component, environment, url, commit, previous, state) SELECT 'other', 'c', 'x', product, component, environment, url, commit, commit, 'held' FROM factory.releases");
  await w.next("b", "two"); const b = w.drive({}, "b");
  await until(w, "b waits", async () => (await w.events("release.waiting", "b")).some((e) => /^c could not put its change live and waits for an answer of a person/.test(e.detail)));
  assert.match(statusOf(await w.l.store.events("b")).outside.join(), /Until then nothing else goes live/);
  // It goes live with a commit that already holds the one of b.
  const newer = w.hub.save({ "README.md": "New shop\n" }); w.site.commit = newer; await pool.query("UPDATE factory.releases SET state = 'replaced' WHERE state = 'live'"); await pool.query("UPDATE factory.releases SET state = 'live', commit = $1, ended_at = now() WHERE id = 'other'", [newer]);
  assert.equal((await b).state, "finished"); assert.equal(w.hub.deployments.length, 1); assert.equal(w.site.commit, newer);
  assert.deepEqual((await w.events("gates.finished", "b")).at(-1).results.map((r: any) => r.outcome), ["pass", "pass"]); assert.deepEqual(await w.rows(), ["run replaced", "c live", "b included"]);
});
it("the page and the messages say what an approval puts live, what is live, and why it was taken back", { live: { data: ["src/**"] } }, async (w) => {
  const show = async (id: string) => { const store = w.l.store, row = (await store.run(id))!, d = await store.definition(id), events = await store.events(id); return { row, d, events, r: runOf({ row, d, events, v: viewOf(row, d, events) }, false, undefined, await store.releases("notes")) }; };
  const project = async () => { const store = w.l.store, seen = await Promise.all((await store.runs()).map(async (row) => { const d = await store.definition(row.definition), events = await store.events(row.id); return { row, d, events, v: viewOf(row, d, events) }; })); return liveOf({ now: new Date(), by: "ann", engine: true, seq: 1, current: [], seen, costs: [], costsRead: null, usage: await store.usage(), lessons: [], releases: await store.releases(), trials: [] }).projects.find((p) => p.id === "notes")!.components[0]!.live!; };
  const said = async (id: string, find: (e: Event) => boolean) => { const x = await show(id), e = x.events.findLast(find)!; assert.ok(e); return messageOf(e, x.row, x.d, x.events, null); };
  const merging = () => w.l.drive((x) => (x.topic.startsWith("check") ? null : { decision: "approve" }), { run: "run", until: (s) => s.waiting.some((x) => x.topic.startsWith("check")) });
  await merging(); let q = (await show("run")).r.question!; assert.equal(q.live![0]!.environment, "production"); assert.deepEqual(q.live![0]!.data, ["src/app.js"]); assert.equal(q.live![0]!.first, true); const approval = q; assert.equal((await project()).commit, undefined);
  await good(w); let x = await show("run"); assert.equal(x.r.release!.state, "live"); assert.ok(x.r.checks!.some((c) => c.name === "Hidden tests on the live product" && c.outcome === "pass")); assert.match(x.r.pullUrl!, /\/pull\//, "a deployment is not a pull request");
  assert.deepEqual([(await project()).commit, (await project()).run], [w.site.commit, "run"]); assert.match((await said("run", (e) => e.type === "release.ended")).text, /The change is live and passed its checks: app in production/); assert.match((await said("run", (e) => e.type === "run.ended")).pull!, /\/pull\//);
  assert.ok((await w.l.store.dueMessages()).some((e) => e.type === "release.ended"));
  await w.next("b", "broken"); await w.drive({}, "b", "release failed"); x = await show("b"); q = x.r.question!;
  assert.match(q.reason!, /Now: app in production answers with version/);
  // The address that the factory asks can be one that nobody else can open. People see it nowhere, until the product file names one for them.
  const inside = x.d.products.notes!.components.app!.live!.url, open = "https://notes.example.com", named = structuredClone(x.d); named.products.notes!.components.app!.live!.public_url = open;
  for (const id of ["run", "b"]) assert.ok(!JSON.stringify((await show(id)).r).includes(inside), id);
  assert.ok(!JSON.stringify(await project()).includes(inside)); assert.deepEqual([approval.live![0]!.address, x.r.release!.parts[0]!.address, (await project()).address], [undefined, undefined, undefined]);
  assert.equal(runOf({ ...x, d: named, v: viewOf(x.row, named, x.events) }, false, undefined, []).release!.parts[0]!.address, open);
  assert.deepEqual(q.answers, ["rollback", "retry", "stop"]); assert.equal(x.r.release!.state, "held"); assert.deepEqual((await project()).open, { run: "b", state: "held" }); assert.match((await said("b", (e) => e.type === "waiting")).text, /nothing else goes live before that/);
  await w.drive({ "release failed": "rollback" }, "b", "rolled back"); x = await show("b"); assert.equal(x.r.release!.state, "rolled_back"); assert.match(x.r.release!.reason!, /AC-1/); assert.equal(statusOf(x.events).outside.join(), "", JSON.stringify(x.events.slice(-14).map((e) => [e.type, e.key, e.data.detail]))); assert.ok(x.r.log.some((e) => e.text === "The change was taken back")); assert.equal((await said("b", (e) => e.type === "release.ended")).head, "Rolled back");
  // What a message says leaves the factory, so it holds no result of a test.
  assert.doesNotMatch(JSON.stringify(await said("b", (e) => e.type === "release.ended")), /AC-1|greet/); assert.equal((await project()).open, undefined);
});
it("without the permission or the login for the tests, nothing is deployed, and the answer says what to do", { mayDeploy: false }, async (w) => {
  const s = await w.drive({}, "run", "release blocked");
  assert.match(s.waiting[0]!.reason, /may not deploy acme\/shop yet[\s\S]*set Deployments to "Read and write"/); assert.deepEqual(await w.rows(), []); assert.match(w.hub.git(["show", "main:src/app.js"]), /one/, "an older app still merges");
});
it("a value that is missing is never a pass", { secret: "short" }, async (w) => {
  const s = await w.drive({}, "run", "release blocked"); assert.match(s.waiting[0]!.reason, /no hidden test could run there. The vault has no value of at least 8 characters for LIVE_TOKEN/); assert.equal(w.hub.deployments.length, 0);
});
it("a test without its value is named as not tried", { scenarios: [scenario("S-1", { path: "/health" }, { status: 200 }), scenario("S-2", { path: "/greet", headers: { authorization: "Token {{token}}" } }, { status: 200 })], live: { values: {} } }, async (w) => {
  await good(w); const r = (await w.events("gates.finished")).at(-1).results[1]; assert.match(r.detail, /1 of 2 hidden tests passed[\s\S]*1 could not be tried/); assert.match(r.remarks[0].title, /Not tried on the live product: S-2/); assert.match(r.remarks[0].text, /Not tried does not mean passed/);
});
it("a test that failed before the merge, and that a person accepted, takes nothing back", {}, async (w) => {
  await good(w); w.setup({ failsBefore: ["S-1"] }); await w.next("b", "broken"); assert.equal((await w.drive({}, "b")).state, "finished");
  const r = (await w.events("gates.finished", "b")).at(-1).results[1]; assert.equal(r.outcome, "skipped"); assert.match(r.detail, /nothing new is proven/); assert.deepEqual(await w.rows(), ["run replaced", "b live"]);
});
it("killed at every risky point, there is one deployment and one way back", { crashes: true }, async (w) => {
  const first = await good(w); await w.next("b", "broken"); assert.equal((await w.drive({ "rolled back": "stop" }, "b")).state, "stopped");
  const points = readFileSync(path.join(w.l.dir, "crashes.txt"), "utf8");
  for (const p of ["release taken live@1#1/1", "asked for deploy", "asked for rollback", "release marked live@1#1/1", "effect after b/live@1#1/1/app/deploy", "effect after b/live@1#1/1/app/rollback/1"]) assert.ok(points.includes(p), p);
  assert.deepEqual(w.hub.deployments.map((d) => d.task), ["deploy", "deploy", "rollback"]); assert.equal(w.site.commit, first); assert.deepEqual(await w.rows(), ["run live", "b rolled_back"]);
});
test("which files change stored data", () => {
  const rule = (data: string[]) => ({ data }) as unknown as LiveRule, files = ["api/bookmarks/migrations/0056_x.py", "api/bookmarks/migrations/old/1.py", "api/bookmarks/models.py", "web/bookmarks/migrations/1.py", "api/schema.sql"];
  assert.deepEqual(touchesData(rule(["bookmarks/migrations/**"]), "api", files), files.slice(0, 2)); assert.deepEqual(touchesData(rule(["**/migrations/*.py", "schema.sql"]), "api/", files), [files[0], files[4]]); assert.deepEqual(touchesData(rule(["*.sql"]), ".", files), []); assert.deepEqual(touchesData(rule([]), ".", files), []);
});
});
