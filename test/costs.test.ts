import "./tidy.ts";
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { ADMIN, lab, sleep, yes } from "./lab.ts";
import { costReader } from "../src/costs/reader.ts";
import type { Definition } from "../src/engine/types.ts";
import type { Event } from "../src/engine/store.ts";
import { modelName, type Cost } from "../src/runner/gateway.ts";
import { Home } from "../src/runner/home.ts";
import { each, monthCosts, waits } from "../src/web/costs.ts";
import { web } from "../src/web/server.ts";
import type { Live, MonthCosts } from "../ui/src/types.ts";

const db = { skip: ADMIN ? false : "set DATABASE_URL to run this", timeout: 120_000 };
const cost = (o: Partial<Cost>): Cost => ({ key: "k", day: "2026-12-30", model: "m", run: "", product: "", stage: "", role: "", usd: 0, input: 0, output: 0, cache_read: 0, cache_write: 0, ...o });
const patch = "diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1,2 +1,2 @@\n one\n-two\n+three\n";
const at = (t: string) => new Date(`2026-${t}Z`);
function known(id: string, events: [string, string, string, object][]) {
  const d = { products: { shop: { id: "shop", title: "Shop", components: { app: {} } } }, pipelines: { change: ["build", "land"] }, stages: { build: {}, land: { effects: ["merge"] } }, features: { f: { title: `Title of ${id}` } } } as unknown as Definition;
  return { d, run: { id, definition: "d", pipeline: "change", product: "shop", feature: "f" }, events: events.map(([t, key, type, data], n): Event => ({ seq: n, run: id, key, type, data: data as any, at: at(t) })) };
}
const built = (n: number) => ({ stage: "build", component: "app", cost_usd: 9, evidence: [], artifact: { type: "change", hash: `h${n}`, body: { version: `v${n}`, patch } } });
const merged = { effect: "merge", component: "app", result: { url: "https://github.com/o/r/pull/7" } };

test("what was paid is divided by what was merged, and failed work counts too", () => {
  const good = known("good", [
    ["12-31T22:00:00", "run:started", "run.started", {}], ["12-31T22:10:00", "build@1#1/app/1:agent", "agent.finished", built(1)], ["12-31T22:20:00", "build@1#1/app/2:agent", "agent.finished", built(2)],
    ["12-31T22:30:00", "a", "waiting", { topic: "land@1#1", why: "approval", artifact: "", allowed: [], workflow: "" }], ["12-31T23:00:00", "b", "decision.made", { topic: "land@1#1", decision: "approve", by: "x" }],
    ["12-31T23:10:00", "c", "effect.applied", merged], ["12-31T23:11:00", "c2", "effect.applied", merged], ["12-31T23:12:00", "run:ended", "run.ended", { result: "finished" }]]);
  const bad = known("bad", [["12-30T10:00:00", "run:started", "run.started", {}], ["12-30T11:00:00", "run:ended", "run.ended", { result: "stopped" }]]);
  const unseen = known("unseen", [["12-29T10:00:00", "run:started", "run.started", {}], ["12-29T11:00:00", "c", "effect.applied", { ...merged, result: { url: "https://github.com/o/r/pull/6" } }], ["12-29T11:00:01", "run:ended", "run.ended", { result: "finished" }]]);
  const costs = [cost({ key: "1", run: "good", stage: "build", role: "builder", usd: 0.5, input: 1000, cache_read: 750, output: 10 }), cost({ key: "2", run: "good", stage: "review", role: "reviewer", usd: 0.25, input: 1000 }), cost({ key: "3", run: "bad", usd: 0.25 }), cost({ key: "4", run: "compare", usd: 2 }), cost({ key: "5", run: "good", day: "2027-01-01", usd: 1 })];
  const m = monthCosts("2026-12", costs, [unseen, bad, good], new Date("2027-01-02")), p = m.products[0]!;
  assert.deepEqual(m.months, ["2027-01", "2026-12"]);
  assert.deepEqual([m.cost.usd, m.merged, m.unknown, p.unknown, m.other], [3, 2, 1, 1, 2]);
  assert.deepEqual([each(p), each(m)], [1, 3], "a merge without a known cost does not halve the price"); assert.equal(each(monthCosts("2026-12", [], [unseen], new Date("2026-12-31"))), null, "not known is not zero");
  assert.deepEqual([p.title, p.cost.usd, p.merged, p.ended, p.ended_merged, p.without, p.waited], ["Shop", 1, 2, 3, 2, 0.25, 1800], "the log's own cost of $9 is not used");
  assert.deepEqual(m.roles.map((r) => [r.stage, r.role, r.cost.usd]), [["build", "builder", 0.5], ["review", "reviewer", 0.25], ["", "", 0.25]]);
  const [a, b, c] = m.runs as any;
  assert.deepEqual([a.id, a.cost.usd, a.merged.length, a.extra, a.lines, a.waited, a.took], ["good", 1.75, 1, 1, 2, 1800, 4320], "a run counts whole, also after the new year, and one pull request once");
  assert.deepEqual([b.id, b.state, b.cost.usd, c.id, c.cost], ["bad", "stopped", 0.25, "unseen", null], "no line at the gateway is not the same as free");
  const next = monthCosts("2027-01", costs, [unseen, bad, good], new Date("2027-01-02")); assert.deepEqual([next.cost.usd, next.merged, next.products[0]!.ended], [1, 0, 0]);
});
test("a model keeps one name on the page, whatever LiteLLM wrote before it", () => {
  assert.deepEqual(["anthropic/deepseek/deepseek-v4.1-flash-1214", "anthropic/z-ai/glm-5.4", "anthropic/claude-sonnet-5-6", "anthropic/gone/model-1"].map(modelName), ["deepseek/deepseek-v4.1-flash-1214", "z-ai/glm-5.4", "claude-sonnet-5-6", "gone/model-1"]);
  for (const real of ["z-ai/glm-5.4", "claude-sonnet-5-6", "openai/gpt-6.2-sol", "anthropic/claude-sonnet-5.6", "anthropic", ""]) assert.equal(modelName(real), real);
  const by = { run: "r", stage: "review", role: "reviewer" }, stored = [cost({ ...by, key: "1", model: "anthropic/z-ai/glm-5.4", usd: 0.25, input: 10 }), cost({ ...by, key: "2", model: "z-ai/glm-5.4", usd: 0.5, input: 20 })], before = JSON.stringify(stored);
  const m = monthCosts("2026-12", stored, [known("r", [["12-30T10:00:00", "run:started", "run.started", {}]])], new Date("2026-12-31"));
  assert.deepEqual(m.roles.map((r) => [r.model, r.cost.usd, r.cost.input]), [["z-ai/glm-5.4", 0.75, 30]]); assert.equal(m.cost.usd, 0.75); assert.equal(JSON.stringify(stored), before, "what is stored stays");
});
test("two questions at the same time are waited for once", () => {
  const e = (t: string, type: string, topic: string) => ({ type, at: at(`12-30T10:${t}:00`), data: { topic } }) as unknown as Event;
  assert.deepEqual(waits([e("00", "waiting", "a"), e("05", "waiting", "b"), e("10", "decision.made", "a"), e("20", "withdrawn", "b"), e("30", "waiting", "c"), e("31", "decision.made", "c"), e("40", "waiting", "open")]).map((w) => (w.to - w.from) / 60_000), [20, 1]);
});
test("costs are copied from the gateway and shown, also when it is away for a while", db, async () => {
  const l = await lab({}), KEY = "a-long-secret-key", home = new Home(path.join(l.dir, "home")), server = web({ store: l.store, home, key: KEY, hosts: ["127.0.0.1"], by: "enrike" });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`, day = new Date().toISOString().slice(0, 10), cookie = (await fetch(`${base}/?key=${KEY}`, { redirect: "manual" })).headers.get("set-cookie")!.split(";")[0]!;
  const go = async (at: string) => { const r = await fetch(base + at, { headers: { cookie } }); return { status: r.status, text: await r.text() }; };
  const live = async () => JSON.parse((await go("/data")).text) as Live, month = async (m = day.slice(0, 7)) => JSON.parse((await go(`/data/costs/${m}`)).text) as MonthCosts, each = async () => (await live()).months[0]!.each;
  let away = false, usd = 0.2; const asked: { since: string; known: number }[] = [], said: string[] = [];
  const gateway = { costs: async (since: string, names: Map<string, any>) => { asked.push({ since, known: names.size }); if (away) throw new Error("no answer"); return [cost({ key: "1", day, run: "run", product: "notes", stage: "build", role: "builder", usd, input: 100, cache_read: 50 })]; }, async *calls() {} };
  const until = async (ok: () => boolean | Promise<boolean>) => { for (let n = 0; n < 200; n++) { if (await ok()) return; await sleep(25); } assert.fail("did not happen"); };
  let reader: ReturnType<typeof costReader> | null = null;
  try {
    assert.equal((await fetch(`${base}/data/costs/${day.slice(0, 7)}`)).status, 401);
    await l.start("fix", "notes"); l.boot(); assert.equal((await l.drive(yes)).state, "finished");
    const early = await live(); assert.equal(early.costsRead, null); assert.deepEqual([early.months[0]!.products[0]!.merged, early.months[0]!.each], [1, null], "not read yet is not zero"); assert.equal((await month()).runs[0]!.cost, "not known"); assert.match((await month()).words, /not read the single calls yet/);
    reader = costReader({ store: l.store, gateway, pollMs: 30, say: (x) => said.push(x) });
    await until(async () => (await each()) === 0.2);
    const p = await month(); assert.deepEqual([p.runs[0]!.result, p.runs[0]!.cost, p.runs[0]!.cached], ["Merged", "$0.20", "50%"]); assert.deepEqual((await live()).paid.map((x) => [x.stage, x.role, x.usd]), [["build", "builder", 0.2]]);
    await until(() => asked.length > 2); assert.equal(asked[0]!.known, 0); assert.equal(asked[2]!.known, 1); assert.ok(asked[2]!.since > asked[0]!.since);
    away = true; await until(() => said.length > 0); const tries = asked.length; await until(() => asked.length > tries + 3); assert.deepEqual(said, ["costs: no answer"]);
    assert.equal(await each(), 0.2);
    away = false; usd = 0.3; await until(async () => (await each()) === 0.3);
    assert.equal((await l.store.costs()).length, 1, "a later reading replaces the earlier one");
    for (const bad of ["2026-13", "x", "2026-1"]) assert.equal((await go(`/data/costs/${bad}`)).status, 404);
    assert.deepEqual((await month("2026-01")).runs, []);
  } finally { await reader?.stop(); server.closeAllConnections(); server.close(); await l.close(); }
});
