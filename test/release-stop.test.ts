// Stopping a run that puts something live. Nothing new begins, and what began ends safely: the log knows what is live before the run ends.
import "./tidy.ts";
import { describe } from "node:test";
import assert from "node:assert/strict";
import { sleep } from "./lab.ts";
import { good, it, until } from "./release-lab.ts";
import { statusOf } from "../src/engine/status.ts";

type W = Parameters<Parameters<typeof it>[2]>[0];
const stop = (w: W, run = "b") => w.l.store.askStop(run, "enrike");
const now = async (w: W, run = "b") => statusOf(await w.l.store.events(run));
const order = async (w: W, run = "b") => (await w.l.store.events(run)).map((e) => e.type).filter((t) => ["release.ended", "run.ended"].includes(t));
/** The pipeline of the product reports at last. */
const report = (w: W, n: number, ok = true) => { const d = w.hub.deployments[n]; if (ok) w.site.commit = d.sha; d.statuses.push({ id: 9000 + n, state: ok ? "success" : "failure" }); };

// Each case has its own database, engine and pretend GitHub, so a few can run at the same time.
describe("stopping a run that puts something live", { concurrency: 3 }, () => {
it("stopped before its turn, nothing is asked for, and the next change says what it brings along", { settings: { minuteMs: 30_000 }, pipeline: ["ok", "hang"] }, async (w) => {
  await good(w); await w.next("b", "two"); const b = w.drive({}, "b").catch(() => null); await until(w, "b deploys", () => w.hub.deployments.length === 2);
  await w.next("c", "three"); const c = w.drive({}, "c"); await until(w, "c waits", async () => (await w.events("release.waiting", "c")).length > 0);
  await stop(w, "c"); const end = await c; assert.equal(end.state, "stopped"); assert.match(end.detail, /the change is merged\. The change was not put live\./); assert.deepEqual(await order(w, "c"), ["release.ended", "run.ended"]);
  assert.equal(w.hub.deployments.length, 2); assert.ok((await w.rows()).includes("c dropped")); report(w, 1); await b;
});
it("stopped while its deployment goes on, the run waits until the new version is live and tested", { settings: { minuteMs: 30_000 }, pipeline: ["ok", "hang"] }, async (w) => {
  await good(w); await w.next("b", "two"); const b = w.drive({}, "b"); await until(w, "b deploys", () => w.hub.deployments.length === 2);
  await stop(w); await sleep(600); const s = await now(w); assert.equal(s.state, "working"); assert.equal(s.stopping, true); assert.deepEqual(s.waiting, []);
  report(w, 1); const end = await b; assert.equal(end.state, "finished", "nothing was left to stop"); assert.deepEqual(await w.rows(), ["run replaced", "b live"]); assert.deepEqual(await order(w), ["release.ended", "run.ended"]);
  const gates = (await w.events("gates.finished", "b")).at(-1).results; assert.deepEqual(gates.map((g: any) => g.outcome), ["pass", "pass"], "a stop is no reason to leave a broken product to people"); assert.equal(w.hub.deployments.length, 2);
});
it("stopped while a broken version goes live, the run takes it back before it ends, and asks nothing", { settings: { minuteMs: 30_000 }, pipeline: ["ok", "hang"] }, async (w) => {
  const first = await good(w); await w.next("b", "broken"); const b = w.drive({}, "b"); await until(w, "b deploys", () => w.hub.deployments.length === 2);
  await stop(w); report(w, 1); const end = await b; assert.equal(end.state, "stopped"); assert.match(end.detail, /was put live and taken back/); assert.equal(w.site.commit, first);
  assert.deepEqual(w.hub.deployments.map((d) => d.task), ["deploy", "deploy", "rollback"]); assert.deepEqual(await w.rows(), ["run live", "b rolled_back"]); assert.ok(!w.asks.some((x) => x.why === "rolled back" && x.topic.startsWith("b")));
});
it("stopped while it goes back, the way back is finished", { settings: { minuteMs: 30_000 }, pipeline: ["ok", "ok", "hang"] }, async (w) => {
  const first = await good(w); await w.next("b", "broken"); const b = w.drive({}, "b"); await until(w, "b goes back", () => w.hub.deployments.length === 3);
  await stop(w); await sleep(400); assert.equal((await now(w)).state, "working"); report(w, 2); assert.equal((await b).state, "stopped"); assert.equal(w.site.commit, first); assert.equal(w.hub.deployments.length, 3); assert.deepEqual(await w.rows(), ["run live", "b rolled_back"]);
});
it("a deployment that was asked for just before a kill is found, also when a stop came in between", { crashes: "^asked for deploy" }, async (w) => {
  // The first release is killed there.
  const s = w.drive(); await until(w, "the deployment", () => w.hub.deployments.length === 1); await stop(w, "run"); const end = await s;
  assert.ok(w.l.starts() >= 2); assert.equal(end.state, "finished"); assert.equal(w.hub.deployments.length, 1); assert.deepEqual(await w.rows(), ["run live"]); assert.deepEqual(await order(w, "run"), ["release.ended", "run.ended"]);
});
for (const [how, set] of [["does not answer", (w: W, on: boolean) => { w.site.away = on; }], ["answers something odd", (w: W, on: boolean) => { w.site.odd = on ? 418 : 0; }]] as const) it(`when GitHub ${how}, a stopped run does not guess whether its deployment was asked for`, { crashes: "^asked for deploy" }, async (w) => {
  const s = w.drive(); await until(w, "the deployment", () => w.hub.deployments.length === 1); set(w, true); await stop(w, "run");
  await until(w, "it waits", async () => (await w.events("effect.waiting", "run")).some((e) => /^The run is stopped, but first it must be known whether its deployment was asked for/.test(e.detail)));
  await sleep(300); const mid = await now(w, "run"); assert.equal(mid.state, "working"); assert.equal(mid.stopping, true); assert.match(mid.outside.join(), /must be known/); assert.deepEqual(await order(w, "run"), []);
  set(w, false); const end = await s; assert.equal(end.state, "finished"); assert.equal(w.hub.deployments.length, 1);
});
it("a deployment whose answer was lost goes to a person, and \"stop\" still looks what became of it", { crashes: "^asked for deploy" }, async (w) => {
  void w.drive({}, "run", "effect failed").catch(() => null); await until(w, "the deployment", () => w.hub.deployments.length === 1); w.site.odd = 418;
  await until(w, "the question", async () => (await now(w, "run")).waiting.some((x) => x.why === "effect failed")); const s = w.drive({ "effect failed": "stop" });
  await until(w, "it waits", async () => (await w.events("effect.waiting", "run")).length > 0); assert.deepEqual(await order(w, "run"), []); w.site.odd = 0;
  const end = await s; assert.equal(end.state, "finished"); assert.deepEqual(await w.rows(), ["run live"]);
});
it("a product that may be down stays a question when its run is stopped", { pipeline: ["ok", "break and fail", "fail"] }, async (w) => {
  const first = await good(w); await w.next("b", "two"); await w.drive({}, "b", "rollback failed"); await stop(w); await sleep(400);
  const s = await now(w); assert.equal(s.state, "waiting"); assert.deepEqual(s.waiting.map((x) => [x.why, x.allowed]), [["rollback failed", ["rollback", "stop"]]]); assert.ok((await w.l.store.dueMessages()).some((e) => e.run === "b" && e.type === "waiting" && e.data.why === "rollback failed"), "and it is still sent");
  const end = await w.drive({ "rollback failed": "rollback" }, "b"); assert.equal(end.state, "stopped"); assert.match(end.detail, /taken back/); assert.equal(w.site.commit, first); assert.equal(w.site.up, true); assert.deepEqual(await w.rows(), ["run live", "b rolled_back"]);
});
it("a new version that did not pass and cannot go back stays a question too, without another try", { first: "broken" }, async (w) => {
  await w.drive({}, "run", "release failed"); await stop(w, "run"); await sleep(400); const s = await now(w, "run"); assert.deepEqual(s.waiting.map((x) => [x.why, x.allowed]), [["release failed", ["stop"]]]);
  const end = await w.drive({ "release failed": "stop" }); assert.equal(end.state, "stopped"); assert.match(end.detail, /please look yourself/); assert.deepEqual(await w.rows(), ["run failed"]); assert.equal(w.hub.deployments.length, 1);
});
it("killed at every risky point while it is stopped, there is still one deployment and one way back", { crashes: "^(effect|asked|release|stop) " }, async (w) => {
  const first = await good(w); await w.next("b", "broken"); const b = w.drive({}, "b"); await until(w, "b deploys", () => w.hub.deployments.length === 2); await stop(w);
  assert.equal((await b).state, "stopped"); assert.equal(w.site.commit, first); assert.deepEqual(w.hub.deployments.map((d) => d.task), ["deploy", "deploy", "rollback"]); assert.deepEqual(await w.rows(), ["run live", "b rolled_back"]); assert.deepEqual(await order(w), ["release.ended", "run.ended"]);
});
});
