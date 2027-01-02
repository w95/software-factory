import "./tidy.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ADMIN, lab, sleep, yes } from "./lab.ts";
import { ledgerOf, ledgerRun, sumOf, type Known } from "../src/costs/ledger.ts";
import { costReader } from "../src/costs/reader.ts";
import type { Event } from "../src/engine/store.ts";
import type { Definition } from "../src/engine/types.ts";
import type { Call } from "../src/runner/gateway.ts";
import { Home } from "../src/runner/home.ts";
import { labelOf } from "../src/runner/label.ts";
import { callOf, LiteLLM } from "../src/runner/litellm.ts";
import { monthInWords, otherCalls, runCalls } from "../src/web/calls.ts";
import { monthCosts } from "../src/web/costs.ts";
import { web } from "../src/web/server.ts";
import type { Live, MonthCosts, RunCalls } from "../ui/src/types.ts";

const db = { skip: ADMIN ? false : "set DATABASE_URL to run this", timeout: 120_000 };
let made = 0;
const call = (o: Partial<Call> = {}): Call => ({ id: `msg_${++made}`, run: "r", product: "shop", stage: "build", role: "builder", attempt: "", model: "m", provider: null, via: "openrouter.ai", start: "2026-12-30T10:00:00.000Z", ms: 1500, ok: true, error: null, input: 1000, output: 100, cache_read: 500, cache_write: 0, reasoning: null, usd: 0.1, parts: null, charged: null, ...o });
const tag = (key: string) => labelOf(`r/${key}`);
const gate = (id: string, outcome: string, more: object = {}) => ({ id, outcome, level: "block", detail: "S3CRET hidden test text", components: [], evidence: [], ...more });

/** The month in the words of the page. "daily" is what LiteLLM's own totals say. */
const month = (l: ReturnType<typeof ledgerOf>, daily = l.sum.usd, read: Date | null = new Date()) => monthInWords(l, { ...monthCosts(l.month, [], [], new Date()), cost: { usd: daily, input: 0, output: 0, cache_read: 0 } }, read);
function known(events: [string, string, object][], id = "r"): Known {
  const d = { products: { shop: { id: "shop", title: "Shop", components: { app: {} } } }, pipelines: { change: ["plan", "build", "land"] }, stages: { plan: { output: "plan" }, build: { gates: [{ id: "tests" }] }, land: {} }, features: { f: { title: "Rename a tag" } } } as unknown as Definition;
  return { d, run: { id, definition: "d", pipeline: "change", product: "shop", feature: "f" }, events: events.map(([key, type, data], n): Event => ({ seq: n, run: id, key, type, data: data as any, at: new Date(Date.UTC(2026, 11, 30, 10, n)) })) };
}
const began = (key: string, component: string | null = "app") => [`${key}:started`, "agent.started", { stage: "build", component }] as [string, string, object];
const ended = (key: string, error = "") => [`${key}:agent`, "agent.finished", { stage: "build", component: "app", cost_usd: 9, evidence: [], ...(error ? { error } : { artifact: { type: "change", hash: "h", body: {} } }) }] as [string, string, object];
const checked = (key: string, ...results: object[]) => [`${key}:gates`, "gates.finished", { stage: "build", component: "app", artifact: "h", results }] as [string, string, object];
const merge = ["m", "effect.applied", { effect: "merge", component: "app", result: { url: "https://github.com/o/r/pull/7" } }] as [string, string, object];

test("each call stands next to the result of its attempt, and failed attempts are part of a merged change", () => {
  const review = `r/review/app/abc/1`;
  const k = known([
    began("plan#1/1", null), [`plan#1/1:agent`, "agent.finished", { stage: "plan", component: null, cost_usd: 0, evidence: [], artifact: {} }], checked("plan#1/1", gate("plan-valid", "pass")),
    began("build@1#1/app/1"), ended("build@1#1/app/1"), checked("build@1#1/app/1", gate("tests", "fail"), gate("review", "skipped", { level: "record" })),
    began("build@1#1/app/2"), ended("build@1#1/app/2", "the budget of $1 for one attempt is used up"),
    began("build@1#2/app/1"), ended("build@1#2/app/1"),
    ["build@1#2/app/1:result:review", "gate.result", gate("review", "pass", { evidence: [{ name: "conversation.jsonl", path: `evidence/${review}/conversation.jsonl` }] })],
    checked("build@1#2/app/1", gate("tests", "pass"), gate("tests-kept", "fail", { level: "warn" })),
    merge, ["e", "run.ended", { result: "finished" }]]);
  const calls = [
    call({ stage: "plan", role: "planner", attempt: tag("plan#1/1"), start: "2026-11-30T23:59:59.000Z", usd: 1, charged: 1 }),
    call({ attempt: tag("build@1#1/app/1"), charged: 0.25 }), call({ attempt: tag("build@1#1/app/1") }),
    call({ attempt: tag("build@1#1/app/2"), usd: 0.5 }), call({ attempt: tag("build@1#2/app/1"), charged: 0 }), call({ stage: "review", role: "reviewer", attempt: labelOf(review) }),
    call({ run: "bench", attempt: labelOf("x"), usd: 2 })];
  const l = ledgerOf("2026-12", calls, [k]), r = l.products[0]!.runs[0]!;
  assert.deepEqual(JSON.parse(JSON.stringify(l)), l, "plain data");
  assert.doesNotMatch(JSON.stringify(l), /S3CRET|budget of/, "no text of a check or an error");
  assert.deepEqual(r.attempts.map((a) => [a.stage, a.component, a.try, a.result, a.passed, a.gates.map((g) => `${g.id} ${g.outcome}`).join()]), [
    ["build", "app", 1, "finished", false, "tests fail,review skipped"], ["build", "app", 2, "cut off", false, ""], ["build", "app", 3, "finished", true, "tests pass,tests-kept fail"], ["review", "app", null, "finished", true, "review pass"]]);
  assert.deepEqual([l.sum.calls, l.other.sum.usd, r.sum.calls, r.state, r.merged[0]!.url], [6, 2, 5, "finished", "https://github.com/o/r/pull/7"]);
  // A price of zero is known. A price that nobody told is not, and it is never filled in.
  const first = r.attempts[0]!.sum; assert.deepEqual([first.calls, first.known, first.charged, first.usd_known], [2, 1, 0.25, 0.1]); assert.deepEqual([r.attempts[1]!.sum.charged, r.attempts[2]!.sum.charged], [null, 0]);
  const [m] = l.merged; assert.equal(m!.sum.calls, 6, "with the plan from November"); assert.ok(Math.abs(m!.sum.usd - 1.9) < 1e-9); assert.ok(Math.abs(m!.failed.usd - 0.7) < 1e-9, "the two attempts that did not pass");
  assert.equal(ledgerRun(k, calls).attempts[0]!.passed, true); assert.equal(ledgerOf("2026-11", calls, [k]).merged.length, 0);
  const t = month(l); assert.deepEqual(t.paid[0]!.attempts.map((a) => [a.name, a.outcome, a.sums.counted, a.sums.charged]), [
    ["build, first try, app", "Sent back: Tests", "$0.20", "$0.25 for 1 of 2 calls"], ["build, repair 1, app", "Cut off", "$0.50", "not known"], ["build, repair 2, app", "Passed with a warning: Existing tests are kept", "$0.10", "$0.00"], ["review, app", "Finished", "$0.10", "not known"]]);
  assert.equal(t.gap, null); assert.match(month(l, l.sum.usd + 1).gap!, /not complete/, "a gap to the daily totals is told"); assert.match(month(l, 0, null).words, /not read the single calls yet/); assert.equal(month(l, 0, null).gap, null);
  const single = runCalls(ledgerRun(k, calls)).attempts.flatMap((a) => a.calls); assert.match(single[0]!.id, /msg_\d+/); assert.ok(single.some((c) => c.charged === "$0.0000")); assert.equal(single.filter((c) => c.charged === "not known").length, 3);
});
test("two rounds of one review are one attempt with the cost of both", () => {
  const review = "r/review/app/abc/1", file = (key: string) => ({ name: "conversation.jsonl", path: `evidence/${key}/conversation.jsonl` }), key = "build@1#1/app/1", calls = [call({ stage: "review", role: "reviewer", attempt: labelOf(review), usd: 1 }), call({ stage: "review", role: "reviewer", attempt: labelOf(`${review}/rest`), usd: 0.3 })];
  for (const [outcome, detail, result] of [["pass", "Read by m in two rounds. It found nothing", "finished"], ["fail", "The independent review is not finished: the reviewer used up its own budget of $1. Two rounds ran, and there is no third. So far it found nothing", "cut off"]] as const) {
    const r = gate("review", outcome, { detail, ...(outcome === "fail" ? { level: "warn" } : {}), evidence: [file(review), file(`${review}/rest`)] }), k = known([began(key), ended(key), [`${key}:result:review`, "gate.result", r], checked(key, r)]), a = ledgerRun(k, calls).attempts.filter((x) => x.stage === "review");
    assert.equal(a.length, 1); assert.deepEqual([a[0]!.component, a[0]!.result, a[0]!.sum.calls, Math.round(a[0]!.sum.usd * 100)], ["app", result, 2, 130]);
    assert.equal(ledgerRun(k, calls.slice(1)).attempts.filter((x) => x.stage === "review").length, 1, "also when only the second one has calls so far");
  }
});
test("an attempt that is still going, one without labels and an unknown run say so", () => {
  const k = known([began("build@1#1/app/1")]), l = ledgerOf("2026-12", [call({ attempt: tag("build@1#1/app/1") }), call({ stage: "", role: "", attempt: "" }), call({ run: "", stage: "", role: "", product: "" })], [k]);
  assert.deepEqual(l.products[0]!.runs[0]!.attempts.map((a) => [a.result, a.passed, a.try]), [["working", null, 1], ["unknown", null, null]]);
  assert.equal(l.other.sum.calls, 1); assert.equal(month(l).paid[0]!.attempts[1]!.name, "Before keys had labels"); assert.match(otherCalls(l.other.calls).words, /^One call, counted \$0\.10, charged not known\.$/); assert.deepEqual(otherCalls([]).attempts, []);
  assert.equal(ledgerOf("2026-12", [call({ attempt: tag("build@1#1/app/1") })], [known([began("build@1#1/app/1"), ["e", "run.ended", { result: "failed" }]])]).products[0]!.runs[0]!.attempts[0]!.result, "cut off", "nothing works after the end of a run");
  assert.deepEqual([sumOf([]).charged, sumOf([]).calls], [null, 0]);
});

test("a cost whose attempt nobody knows is never shown as zero", () => {
  const good = "build@1#2/app/1", bad = "build@1#1/app/1", open = "build@1#3/app/1", bare = { stage: "", role: "", attempt: "" };
  const log = known([began(bad), ended(bad), checked(bad, gate("tests", "fail")), began(good), ended(good), checked(good, gate("tests", "pass")), began(open), merge]);
  const show = (...calls: Call[]) => {
    const l = ledgerOf("2026-12", calls, [log]), m = l.merged[0]!, r = ledgerRun(log, calls);
    assert.deepEqual(JSON.parse(JSON.stringify(l)), l); assert.deepEqual([m.failed, m.unknown, m.undecided], [r.failed, r.unknown, r.undecided]);
    const cell = month(l).merged[0]!.failed, single = runCalls(r).words;
    if (single.includes("Attempts that did not pass")) assert.ok(single.includes(`Attempts that did not pass: ${cell}.`), "both places say the same"); else assert.equal(cell, "$0.00");
    return { cell, m };
  };
  const failed = call({ attempt: tag(bad), usd: 0.5 }), passed = call({ attempt: tag(good), usd: 1 }), working = call({ attempt: tag(open), usd: 0.2 }), unlabelled = call({ ...bare, usd: 0.3 }), strange = call({ attempt: labelOf("r/not in the log"), usd: 0.4 });
  // All known.
  assert.equal(show(failed, passed).cell, "$0.50"); assert.equal(show(passed).cell, "$0.00", "a zero that is known stays a zero");
  // Nothing known.
  const none = show(unlabelled, strange); assert.equal(none.cell, "not known"); assert.deepEqual([none.m.failed.calls, none.m.unknown.calls, none.m.undecided.calls], [0, 2, 0]); assert.ok(Math.abs(none.m.unknown.usd - 0.7) < 1e-9);
  // A part is known.
  assert.equal(show(failed, passed, unlabelled).cell, "$0.50, not known for another $0.30"); assert.equal(show(passed, unlabelled).cell, "$0.00, not known for another $0.30");
  // Still working is neither failed nor unknown.
  const going = show(working); assert.equal(going.cell, "not decided yet"); assert.deepEqual([going.m.failed.calls, going.m.unknown.calls, going.m.undecided.calls], [0, 0, 1]);
  assert.equal(show(failed, working, unlabelled).cell, "$0.50, not known for another $0.30, not decided yet for another $0.20"); assert.equal(show(working, unlabelled).cell, "not known for $0.30, not decided yet for $0.20");
});
test("calls without an answer stay in the number of calls, and the page says how many they are", () => {
  const k = known([began("build@1#1/app/1"), ended("build@1#1/app/1"), checked("build@1#1/app/1", gate("tests", "pass")), merge]), settle = () => call({ stage: "", role: "", attempt: "", ok: false, error: "400", usd: 0 }), good = call({ attempt: tag("build@1#1/app/1") });
  const of = (...calls: Call[]) => { const l = ledgerOf("2026-12", calls, [k]); return { l, text: month(l).words, failed: month(l).merged[0]!.failed, single: runCalls(ledgerRun(k, calls)).words }; };
  const some = of(good, settle(), settle()); assert.deepEqual([some.l.sum.calls, some.l.sum.unanswered], [3, 2]);
  assert.match(some.text, /3 calls in December 2026, 2 of them got no answer\. LiteLLM/); assert.match(some.single, /3 calls \(2 of them got no answer\), counted/); assert.equal(some.failed, "$0.00", "calls that cost nothing leave a known amount known");
  assert.match(of(settle()).text, /One call in December 2026, it got no answer\./); assert.equal(of(settle()).failed, "not known"); assert.doesNotMatch(of(good).text, /no answer/);
});

const line = (n: number, start: string, more: object = {}, note: object | null = null) => ({
  request_id: `msg_${n}`, api_key: "k1", call_type: "anthropic_messages", status: "success", spend: 0.0043, prompt_tokens: 6200, completion_tokens: 300, startTime: start, endTime: start, request_duration_ms: 1200, model: "anthropic/z-ai/glm-5.4", model_group: "z-ai/glm-5.4", api_base: "https://openrouter.ai/api/v1/messages",
  metadata: { user_api_key_alias: `shop run-1 build builder ${tag("x")}`, usage_object: { cost: 0.0043, cache_read_input_tokens: 5000, cache_creation_input_tokens: 200, completion_tokens_details: { reasoning_tokens: 40 } }, cost_breakdown: { input_cost: 0.00298, output_cost: 0.00132, cache_read_cost: 0.0013, cache_creation_cost: 0.00028, reasoning_cost: 0.000176, total_cost: 0.0043 }, spend_logs_metadata: note }, ...more,
});
test("LiteLLM's own number is never taken for the charged price, and only names and numbers are kept", () => {
  const by = new Map([["k1", { run: "old", product: "shop", stage: "", role: "" }]]);
  const plain = callOf(line(1, "2026-12-30T10:00:00.000+00:00") as any, by);
  assert.deepEqual([plain.usd, plain.charged, plain.provider, plain.via, plain.attempt, plain.run, plain.reasoning, plain.cache_write, plain.ms], [0.0043, null, null, "openrouter.ai", tag("x"), "run-1", 40, 200, 1200]);
  assert.deepEqual(plain.parts, { input: 0.00298, output: 0.00132, cache_read: 0.0013, cache_write: 0.00028, reasoning: 0.000176 });
  const told = callOf(line(2, "2026-12-30T10:00:00Z", {}, { charged_usd: 0.0123, charged_by: "Host" }) as any, by); assert.deepEqual([told.charged, told.provider], [0.0123, "Host"]);
  for (const bad of ["0.01", -1, true, null, Number.NaN]) assert.equal(callOf(line(3, "2026-12-30T10:00:00Z", {}, { charged_usd: bad }) as any, by).charged, null, String(bad));
  const failed = callOf({ ...line(4, "2026-12-30T10:00:00Z"), status: "failure", spend: 0, metadata: { user_api_key_alias: null, error_information: { error_code: "401", error_message: "S3CRET" } } } as any, by);
  assert.deepEqual([failed.ok, failed.error, failed.run, failed.attempt, failed.parts, failed.charged], [false, "401", "old", "", null, null]); assert.doesNotMatch(JSON.stringify(failed), /S3CRET|k1/);
});
test("more than one page is read whole, also when many calls began in the same second", { timeout: 20_000 }, async () => {
  const at = (n: number) => `2026-12-30T10:00:${String(n < 7 ? 5 : n + 3).padStart(2, "0")}.000+00:00`, all = Array.from({ length: 20 }, (_, n) => line(n, at(n), n === 19 ? { call_type: "call_mcp_tool", spend: 0 } : {})), asked: string[] = [];
  const server = createServer((q, r) => {
    const u = new URL(q.url!, "http://x").searchParams, from = Date.parse(`${u.get("start_date")!.replace(" ", "T")}Z`), size = Number(u.get("page_size")), page = Number(u.get("page")); asked.push(q.url!);
    r.setHeader("content-type", "application/json"); r.end(JSON.stringify({ data: all.filter((x) => Date.parse(x.startTime) >= from).slice((page - 1) * size, page * size) }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const home = new Home(mkdtempSync(path.join(tmpdir(), "factory-home-"))); writeFileSync(home.at("gateway.key"), "sk-test");
    const g = new LiteLLM(home, `http://127.0.0.1:${(server.address() as { port: number }).port}`), got: Call[] = [];
    for await (const some of g.calls(new Date("2026-12-30T00:00:00Z"), new Map(), 3)) { assert.ok(some.length <= 3); got.push(...some); }
    assert.equal(new Set(got.map((c) => c.id)).size, 19, "every model call, and not the free line of a tool"); assert.ok(asked.length > 7); assert.ok(asked.every((x) => x.startsWith("/spend/logs/v2?team_id=factory")), "this address leaves out the prompts");
  } finally { server.closeAllConnections(); server.close(); }
});
test("a repeated reading adds nothing twice, and a call that arrives late is found", db, async () => {
  const l = await lab({}), KEY = "a-long-secret-key", asked: { since: Date; known: number }[] = [], said: string[] = [], server = web({ store: l.store, home: new Home(path.join(l.dir, "home")), key: KEY, hosts: ["127.0.0.1"], by: "enrike" });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`, cookie = (await fetch(`${base}/?key=${KEY}`, { redirect: "manual" })).headers.get("set-cookie")!.split(";")[0]!, now = new Date(), start = (ms: number) => new Date(+now - ms).toISOString();
  const page = async (at: string) => { const r = await fetch(base + at, { headers: { cookie } }); return { status: r.status, text: await r.text() }; };
  const until = async (ok: () => boolean | Promise<boolean>) => { for (let n = 0; n < 200; n++) { if (await ok()) return; await sleep(25); } assert.fail("did not happen"); };
  const lines = [[call({ id: "a", run: "run", product: "notes", start: start(3000), charged: 0.2 })], [call({ id: "b", run: "run", product: "notes", start: start(2000) })]];
  let broken = false;
  const gateway = {
    costs: async () => [{ key: "k", day: now.toISOString().slice(0, 10), model: "m", run: "run", product: "notes", stage: "build", role: "builder", usd: 0.2, input: 1, output: 1, cache_read: 0, cache_write: 0 }],
    async *calls(since: Date, names: Map<string, unknown>) { asked.push({ since, known: names.size }); yield lines[0]!; if (broken) throw new Error("away in the middle"); yield* lines.slice(1); },
  };
  const count = async () => (await l.store.pool.query("SELECT count(*)::int AS n, count(DISTINCT xmin::text)::int AS written FROM factory.calls")).rows[0];
  let reader = costReader({ store: l.store, gateway, pollMs: 20, say: (x) => said.push(x) });
  try {
    await l.start("fix", "notes"); l.boot(); assert.equal((await l.drive(yes)).state, "finished");
    await until(() => asked.length > 5);
    const before = await count(); assert.equal(before.n, 2);
    const ids = (await l.store.pool.query("SELECT id, xmin::text FROM factory.calls ORDER BY id")).rows; await until(() => asked.length > 9);
    assert.deepEqual((await l.store.pool.query("SELECT id, xmin::text FROM factory.calls ORDER BY id")).rows, ids, "the same line is not even written again");
    assert.ok(+now - +asked[0]!.since > 300 * 86_400_000, "everything once"); assert.ok(Date.now() - +asked.at(-1)!.since < 3_600_000 && Date.now() - +asked.at(-1)!.since > 1_500_000, "then only a little, but enough for a call that took long"); assert.equal(asked[0]!.known, 1, "names of old keys help");
    // It began before the others, but LiteLLM wrote it down only now.
    lines.push([call({ id: "late", run: "run", product: "notes", start: start(600_000) })]); await until(async () => (await count()).n === 3);
    assert.deepEqual((await l.store.calls(null, ["run"])).map((c) => c.id), ["late", "a", "b"]);
    // The gateway goes away between two parts. The time of the last whole reading must not move on.
    broken = true; await until(() => said.length > 0); const stood = await l.store.callsRead(); lines.push([call({ id: "after", run: "elsewhere", start: start(1000) })]); await sleep(100);
    assert.deepEqual(await l.store.callsRead(), stood); assert.equal((await count()).n, 3); assert.deepEqual(said, ["costs: away in the middle"]);
    broken = false; await until(async () => (await count()).n === 4);
    await reader.stop(); const seen = asked.length; reader = costReader({ store: l.store, gateway, pollMs: 20 }); await until(() => asked.length > seen); const again = Date.now() - +asked[seen]!.since; assert.ok(again > 86_000_000 && again < 90_000_000, "after a restart it looks back one day");
    const at = now.toISOString().slice(0, 7), get = async <T,>(from: string) => { const r = await page(from); assert.equal(r.status, 200, from); return JSON.parse(r.text) as T; };
    const m = await get<MonthCosts>(`/data/costs/${at}`); assert.match(m.words, /^4 calls in/); assert.equal(m.paid[0]!.sums.charged, "$0.20 for 1 of 3 calls"); assert.equal(m.merged[0]!.id, "run"); assert.match(m.other!, /^One call outside of runs/); assert.equal((await get<Live>("/data")).months[0]!.each, 0.2, "the daily totals did not change");
    const run = await get<RunCalls>("/data/runs/run/calls"); assert.deepEqual(run.attempts.flatMap((a) => a.calls.map((c) => [c.id, c.charged])).sort(), [["a", "$0.2000"], ["b", "not known"], ["late", "not known"]]);
    assert.deepEqual((await get<RunCalls>(`/data/costs/${at}/other`)).attempts.flatMap((a) => a.calls.map((c) => c.id)), ["after"]); for (const bad of ["/data/runs/none/calls", "/data/costs/2026-13/other", "/data/costs"]) assert.equal((await page(bad)).status, 404);
  } finally { await reader.stop(); server.closeAllConnections(); server.close(); await l.close(); }
});

test("a review that was cut off is told as cut off, and only one that brought nothing is a failed cost", () => {
  const cut = "the budget of $1 for one attempt is used up", at = (n: number) => `r/review/app/abc/${n}`, said = (n: number, detail: string): [string, string, object] => [`build@1#${n}/app/1:result:review`, "gate.result", gate("review", "fail", { level: "warn", detail, evidence: [{ name: "conversation.jsonl", path: `evidence/${at(n)}/conversation.jsonl` }] })];
  const k = known([said(1, `The independent review did not happen: ${cut}`), said(2, `The independent review is not finished: ${cut}. By its own word it read 1 of 2`), said(3, "The independent review is not finished: the reviewer left changed files out. By its own word it read 1 of 2"),
    said(4, "The independent review brought no result: it was started, but the reviewer used up its own budget of $1, and it had saved nothing that can be used"), said(5, "The independent review is not finished: the reviewer used up its own 15 minutes. By its own word it read 1 of 2"), said(6, "The independent review did not happen: the key was not accepted")]);
  const l = ledgerRun(k, [1, 2, 3, 4, 5, 6].map((n) => call({ stage: "review", role: "reviewer", attempt: labelOf(at(n)) })));
  assert.deepEqual(l.attempts.map((a) => [a.result, a.passed]), [["cut off", false], ["cut off", true], ["finished", true], ["cut off", false], ["cut off", true], ["failed", false]]); assert.equal(l.failed.calls, 3);
});
