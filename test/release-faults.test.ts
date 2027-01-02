// What goes wrong around a release and is no fault of the change, trying again, and kills in between. Nothing goes live twice, and the log knows what is live.
import "./tidy.ts";
import { describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { sleep } from "./lab.ts";
import { good, it, until, type W } from "./release-lab.ts";
import { statusOf } from "../src/engine/status.ts";
import { messageOf } from "../src/messages/messages.ts";

const now = async (w: W, run = "b") => statusOf(await w.l.store.events(run)), tasks = (w: W) => w.hub.deployments.map((d) => d.task), ended = async (w: W, run = "b") => (await w.events("release.ended", run)).at(-1);
/** The pipeline of the product reports at last. */
const report = (w: W, n: number) => { const d = w.hub.deployments[n]; w.site.commit = d.sha; d.statuses.push({ id: 9000 + n, state: "success" }); };
/** The deployment with this number is asked for, and the log says so. */
const asked = (w: W, n: number, run = "b") => until(w, `deployment ${n}`, async () => w.hub.deployments.length === n && (await w.events("effect.applied", run)).at(-1)?.result?.deployment === w.hub.deployments[n - 1].id);
/** No agent heard of it, and no repair round was used: each stage worked once. */
const calm = (w: W) => { const keys: string[] = w.l.calls().map((c) => c.key); assert.ok(keys.every((k) => /\/1$/.test(k)), keys.join()); assert.ok(w.l.calls().every((c) => !c.feedback)); };
const hang = { settings: { minuteMs: 1500 }, faultMs: 300, pipeline: ["ok", "hang"] as ("ok" | "hang")[] };
const problems = [["does not answer", (w: W, on: boolean) => { w.site.away = on; }], ["refuses the question", (w: W, on: boolean) => { w.site.odd = on ? 401 : 0; }]] as const;

// Each case has its own database, engine and pretend GitHub, so a few can run at the same time.
describe("faults and retries around a release", { concurrency: 3 }, () => {
for (const [how, set] of problems) it(`when GitHub ${how} during a release, it waits, and then the good version passes`, { ...hang, settings: { minuteMs: 30_000 } }, async (w) => {
  await good(w); await w.next("b", "two"); const b = w.drive({}, "b"); await asked(w, 2); set(w, true); report(w, 1);
  await until(w, "it waits", async () => (await now(w)).outside.some((x) => /nobody can see what the pipeline of app did/.test(x))); await sleep(1500); assert.equal((await now(w)).state, "working"); set(w, false);
  assert.equal((await b).state, "finished"); assert.deepEqual(tasks(w), ["deploy", "deploy"]); assert.deepEqual(await w.rows(), ["run replaced", "b live"]); calm(w);
});
for (const [how, set] of problems) it(`when GitHub ${how} for too long, a person is asked, and looking again puts nothing live twice`, hang, async (w) => {
  await good(w); await w.next("b", "two"); const b = w.drive({}, "b", "release unclear"); await asked(w, 2); set(w, true); report(w, 1); const q = (await b).waiting[0]!;
  assert.match(q.reason, /This is a fault of the factory or of GitHub, and says nothing about the change[\s\S]*answers with version [0-9a-f]{12}, the new one/); assert.deepEqual(q.allowed, ["rollback", "retry", "stop"]); assert.deepEqual(await w.rows(), ["run live", "b held"]); assert.deepEqual(tasks(w), ["deploy", "deploy"]);
  const e = (await w.l.store.dueMessages()).find((x) => x.run === "b" && x.type === "waiting" && x.data.why === "release unclear")!; assert.match(messageOf(e, (await w.l.store.run("b"))!, await w.l.store.definition("b"), await w.l.store.events("b"), null).text, /nobody could check it/);
  set(w, false); assert.equal((await w.drive({ "release unclear": "retry" }, "b")).state, "finished"); assert.deepEqual(tasks(w), ["deploy", "deploy"]); assert.deepEqual(await w.rows(), ["run replaced", "b live"]); calm(w);
});
it("a person can go back from a version that nobody could check, and the log does not blame the change", hang, async (w) => {
  const first = await good(w); await w.next("b", "two"); const b = w.drive({}, "b", "release unclear"); await asked(w, 2); w.site.odd = 401; report(w, 1); await b; w.site.odd = 0;
  const s = await w.drive({ "release unclear": "rollback" }, "b", "rolled back"); assert.match(s.waiting[0]!.reason, /^Nobody could check the new version, and a person went back/); assert.equal(w.site.commit, first); assert.deepEqual(tasks(w), ["deploy", "deploy", "rollback"]); assert.equal((await ended(w)).unclear, true);
});
it("a run that is stopped while nobody can look still asks, can look again, and ends with the version that is live", hang, async (w) => {
  await good(w); await w.next("b", "two"); const b = w.drive({}, "b", "release unclear"); await asked(w, 2); w.site.odd = 401; report(w, 1); await b; await w.l.store.askStop("b", "enrike"); await sleep(400);
  assert.deepEqual((await now(w)).waiting.map((x) => [x.why, x.allowed]), [["release unclear", ["rollback", "retry", "stop"]]]); w.site.odd = 0;
  assert.equal((await w.drive({ "release unclear": "retry" }, "b")).state, "finished"); assert.deepEqual(tasks(w), ["deploy", "deploy"]); assert.deepEqual(await w.rows(), ["run replaced", "b live"]);
});
it("the first release that nobody can check has no way back, and \"stop\" leaves the next one free", { ...hang, pipeline: ["hang"] }, async (w) => {
  const s = w.drive({}, "run", "release unclear"); await asked(w, 1, "run"); w.site.odd = 401; report(w, 0); assert.deepEqual((await s).waiting[0]!.allowed, ["retry", "stop"]); await w.l.store.askStop("run", "enrike"); await sleep(300);
  const end = await w.drive({ "release unclear": "stop" }); assert.equal(end.state, "stopped"); assert.match(end.detail, new RegExp(`please look yourself\\. When the run ended: app in production answers with version ${w.site.commit.slice(0, 12)}, the new one`)); assert.deepEqual(await w.rows(), ["run failed"]); w.site.odd = 0;
  await w.next("b", "two"); assert.equal((await w.drive({ release: "approve" }, "b")).state, "finished"); assert.deepEqual(await w.rows(), ["run failed", "b live"]);
});
for (const [how, set] of problems) it(`when GitHub ${how} on the way back, the run does not break off`, { ...hang, settings: { minuteMs: 30_000 }, pipeline: ["ok", "ok", "hang"] }, async (w) => {
  const first = await good(w); await w.next("b", "broken"); const b = w.drive({}, "b", "rolled back"); await asked(w, 3); set(w, true); report(w, 2);
  await until(w, "it waits", async () => (await now(w)).outside.some((x) => /nobody can see/.test(x))); await sleep(1000); assert.equal((await now(w)).state, "working"); set(w, false);
  await b; assert.equal(w.site.commit, first); assert.deepEqual(tasks(w), ["deploy", "deploy", "rollback"]); assert.deepEqual(await w.rows(), ["run live", "b rolled_back"]);
});
it("a way back that nobody can see for too long goes to a person, and is not called done", { ...hang, pipeline: ["ok", "ok", "hang"] }, async (w) => {
  const first = await good(w); await w.next("b", "broken"); const b = w.drive({}, "b", "rollback failed"); await asked(w, 3); w.site.odd = 401; report(w, 2); assert.match((await b).waiting[0]!.reason, /nobody can see what the pipeline of app did/); assert.deepEqual(await w.rows(), ["run live", "b held"]); w.site.odd = 0;
  await w.drive({ "rollback failed": "rollback" }, "b", "rolled back"); assert.equal(w.site.commit, first); assert.deepEqual(await w.rows(), ["run live", "b rolled_back"]);
});
// linkding's own first release is like this: there is no version to go back to.
it("\"retry\" after a first release that failed asks for one new deployment, also with a kill at every risky point", { pipeline: ["lie", "ok"], crashes: "^(effect|asked|release|decided|decision|waiting) ?.*live@" }, async (w) => {
  const s = await w.drive({ "release failed": "retry" }); assert.equal(s.state, "finished"); assert.equal(w.site.commit, w.hub.ref("main")); assert.deepEqual(await w.rows(), ["run failed", "run live"]);
  assert.deepEqual(w.hub.deployments.map((d) => d.payload.factory), ["run/live@1#1/1/app/deploy", "run/live@1#1/2/app/deploy"]); calm(w);
  const points = readFileSync(path.join(w.l.dir, "crashes.txt"), "utf8"); for (const p of ["release taken live@1#1/1", "release marked live@1#1/1", "decided live@1#1/1/failed", "release taken live@1#1/2", "effect after run/live@1#1/2/app/deploy", "release marked live@1#1/2"]) assert.ok(points.includes(p), p);
});
it("\"retry\" after a live check that failed goes live once more, also with kills", { pipeline: ["ok", "ok", "ok", "ok"], crashes: "^(effect|asked|release|decided) ?.*(b/)?live@" }, async (w) => {
  const first = await good(w); await w.next("b", "broken"); await w.drive({ "rolled back": ["retry", "stop"] }, "b");
  assert.equal(w.site.commit, first); assert.deepEqual(tasks(w), ["deploy", "deploy", "rollback", "deploy", "rollback"]); assert.equal(new Set(w.hub.deployments.map((d) => d.payload.factory)).size, 5); assert.deepEqual(await w.rows(), ["run live", "b rolled_back", "b rolled_back"]); calm(w);
});
it("looking again after kills still puts nothing live twice", { ...hang, crashes: "^(effect|asked|release|decided|waiting|gates) ?.*live@" }, async (w) => {
  await good(w); await w.next("b", "two"); const b = w.drive({}, "b", "release unclear"); await asked(w, 2); w.site.odd = 401; report(w, 1); await b; w.site.odd = 0;
  assert.equal((await w.drive({ "release unclear": "retry" }, "b")).state, "finished"); assert.deepEqual(tasks(w), ["deploy", "deploy"]); assert.deepEqual(await w.rows(), ["run replaced", "b live"]);
  const points = readFileSync(path.join(w.l.dir, "crashes.txt"), "utf8"); for (const p of ["decided live@1#1/1/unclear/1", "gates after live@1#1/1/look/2"]) assert.ok(points.includes(p), p);
});
for (const [point, state] of [["release taken live@1#1/1", "dropped"], ["effect before b/live@1#1/1/app/deploy", "dropped"], ["asked for deploy", "live"]] as const) it(`killed at "${point}" and stopped before it is back, the log names the version that is live`, {}, async (w) => {
  const first = await good(w); await w.l.stop(); w.setup({ crashes: `^${point}$` }); w.l.stayDown(true); w.l.boot(); await w.next("b", "two");
  const b = w.drive({}, "b"); await until(w, "the kill", () => !w.l.runs()); assert.equal(await w.l.store.askStop("b", "enrike"), true); w.l.stayDown(false); w.l.boot(); const end = await b;
  // What was asked for before the kill is finished and tested. Before that nothing begins.
  if (state === "live") { assert.equal(end.state, "finished"); assert.deepEqual(tasks(w), ["deploy", "deploy"]); assert.deepEqual(await w.rows(), ["run replaced", "b live"]); assert.equal((await ended(w)).parts[0].commit, w.site.commit); return; }
  assert.equal(end.state, "stopped"); assert.match(end.detail, new RegExp(`The change was not put live\\. The last version that was proven live: app ${first.slice(0, 12)}\\.`)); assert.deepEqual(tasks(w), ["deploy"]); assert.deepEqual(await w.rows(), ["run live", "b dropped"]); assert.equal(w.site.commit, first);
});
it("stopped while a broken version is live, the end of the log names the version that came back", { settings: { minuteMs: 30_000 }, pipeline: ["ok", "hang"] }, async (w) => {
  const first = await good(w); await w.next("b", "broken"); const b = w.drive({}, "b"); await asked(w, 2); await w.l.store.askStop("b", "enrike"); report(w, 1);
  assert.match((await b).detail, new RegExp(`taken back, so the version from before is live\\. Live now: app ${first.slice(0, 12)}\\.`)); assert.equal(w.site.commit, first);
});
});
