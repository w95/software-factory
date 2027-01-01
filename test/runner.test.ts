import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AgentInput } from "../src/engine/types.ts";
import type { ModelGateway } from "../src/runner/gateway.ts";
import type { Repos } from "../src/runner/git.ts";
import { Home } from "../src/runner/home.ts";
import { LiteLLM } from "../src/runner/litellm.ts";
import { answersIn, labelOf, Runner } from "../src/runner/runner.ts";
import type { Sandboxes } from "../src/runner/sandbox.ts";

const row = (id: string, spend: number, status = "success") => ({ request_id: id, status, spend, call_type: "anthropic_messages", model: "m", endTime: new Date().toISOString(), metadata: {} });
/** A pretend LiteLLM that writes its lines late. It keeps every request, so a test can see that nothing but reading happens. */
async function late(lines: { after: number; row: ReturnType<typeof row> }[]) {
  const began = Date.now(), asked: string[] = [];
  const server = http.createServer((q, r) => { asked.push(`${q.method} ${q.url!.split("?")[0]}`); r.setHeader("content-type", "application/json"); r.end(JSON.stringify({ data: lines.filter((l) => Date.now() - began >= l.after).map((l) => l.row) })); });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const dir = mkdtempSync(path.join(tmpdir(), "factory-spend-")); for (const f of ["attempt.key", "gateway.key"]) writeFileSync(path.join(dir, f), "x");
  const gateway = new LiteLLM({ key: (n: string) => path.join(dir, n) } as unknown as Home, `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  return { gateway, asked, took: () => Date.now() - began, close: () => server.close() };
}

test("the final cost waits for the last answer's line, and only reads", async () => {
  const l = await late([{ after: 0, row: row("msg_1", 0.1) }, { after: 1500, row: row("msg_2", 0.2) }]);
  assert.ok(Math.abs((await l.gateway.finalSpend("a", ["msg_1", "msg_2"])) - 0.3) < 1e-9);
  assert.ok(l.took() >= 1500 && l.took() < 5000, `${l.took()}`); assert.deepEqual([...new Set(l.asked)], ["GET /spend/logs/v2"]); l.close();
});
test("an agent that was cut off can have paid for an answer it never got, so its lines must have stopped coming", async () => {
  const l = await late([{ after: 0, row: row("msg_1", 0.1) }, { after: 5000, row: row("msg_lost", 0.2) }]);
  assert.ok(Math.abs((await l.gateway.finalSpend("a", ["msg_1"], true)) - 0.3) < 1e-9); l.close();
});
test("an answer that never gets a line does not hold up the attempt for ever", { timeout: 60_000 }, async () => {
  const l = await late([{ after: 0, row: row("msg_1", 0.1) }]);
  assert.equal(await l.gateway.finalSpend("a", ["msg_1", "msg_broken"]), 0.1); assert.ok(l.took() >= 30_000); l.close();
});
test("the answers in a conversation are the model's own, each once", () => {
  const say = (id: string, type = "assistant") => JSON.stringify({ type, message: { id } });
  assert.deepEqual(answersIn([say("msg_1"), say("msg_1"), say("6f0c-made-up"), say("msg_x", "user"), "not json", '{"type":"result"}', say("msg_2")].join("\n")), ["msg_1", "msg_2"]);
  assert.deepEqual(answersIn(null), []);
});
test("an attempt that fails before its agent starts leaves no open key", async () => {
  const seen: string[] = [], gateway = { open: async (l: string) => { seen.push(`open ${l}`); return { key: "k", tools: null }; }, revoke: async (l: string) => { seen.push(`revoke ${l}`); } } as unknown as ModelGateway;
  const component = { kind: "web", repository: "r", path: ".", provides: [], uses: [], image: "", ci: "none", reruns: 1, commands: {}, env: {} };
  const input = { run: "r", key: "r/build/1", stage: "build", role: "builder", output: "change", settings: { harness: "claude-code", minutes: 1, budget_usd: 1, tools: [], model: "m" }, component: "app", product: { id: "p", components: { app: component } } } as unknown as AgentInput;
  const runner = new Runner({ home: new Home(mkdtempSync(path.join(tmpdir(), "factory-early-"))), gateway, sandboxes: { find: async () => null } as unknown as Sandboxes, repos: { head: async () => { throw new Error("no such repository"); } } as unknown as Repos, gatewayHost: async () => "h" } as unknown as ConstructorParameters<typeof Runner>[0]);
  await assert.rejects(runner.work(input), /no such repository/);
  assert.deepEqual(seen, [`open ${labelOf("r/build/1")}`, `revoke ${labelOf("r/build/1")}`]);
});

test("what a reviewer saved before it was cut off is kept and marked, and no other agent's is", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "factory-cut-")), component = { kind: "web", repository: "r", path: ".", provides: [], uses: [], image: "", ci: "none", reruns: 1, commands: {}, env: {} };
  let closed = 0, result: string | null = null; const work = (key: string, review: boolean) => {
    const files: Record<string, () => string | null> = { "/task/ready": () => "yes", "/task/env.json": () => "{}", "/task/exit": () => "124", "/task/out/result.json": () => result, "/task/out/1.control": () => "c", "/task/out/1.proof": () => "p" };
    const box = { read: async (f: string) => files[f]?.() ?? null, start: async () => {}, close: async () => { closed++; } }, home = new Home(dir); home.prepare(); home.remember(labelOf(key), { start: {} });
    const gateway = { open: async () => ({ key: "k", tools: null }), revoke: async () => {}, finalSpend: async () => 0.7 } as unknown as ModelGateway;
    const input = { run: "r", key, stage: "review", role: "reviewer", output: "review", settings: { harness: "claude-code", minutes: 15, budget_usd: 1, tools: [], model: "m" }, component: review ? "app" : null, product: { id: "p", components: { app: component } }, ...(review ? { review: { base: "b", patch: "" } } : {}) } as unknown as AgentInput;
    return new Runner({ home, gateway, sandboxes: { find: async () => box } as unknown as Sandboxes, repos: {} as Repos, gatewayHost: async () => "h" } as unknown as ConstructorParameters<typeof Runner>[0]).work(input);
  };
  result = JSON.stringify({ finished: true, cut: "", read: ["a"], findings: [{ title: "x", test: { number: 1, path: "t.py" } }] });
  const r = await work("r/review/1", true); assert.equal(r.body.cut, "the agent did not finish in 15 minutes", "the agent cannot say that it was not cut off"); assert.equal(r.cost_usd, 0.7); assert.deepEqual((r.body.findings as any)[0].test, { number: 1, path: "t.py", control: "c", proof: "p" });
  for (const bad of [null, '{"findings": [', '{"read": ["a"]}']) { result = bad; await assert.rejects(work(`r/review/${bad}`, true), /did not finish in 15 minutes/); }
  result = '{"findings": []}'; await assert.rejects(work("r/plan/1", false), /did not finish in 15 minutes/); assert.equal(closed, 5);
});
test("what the builder spent does not make the reviewer's limit smaller", async () => {
  const keys = new Map<string, any>(), dir = mkdtempSync(path.join(tmpdir(), "factory-limit-")); for (const f of ["attempt.key", "gateway.key"]) writeFileSync(path.join(dir, f), "x"); writeFileSync(path.join(dir, "gateway.json"), JSON.stringify({ month_usd: 25, servers: [] }));
  const server = http.createServer(async (q, r) => {
    let b = ""; for await (const c of q) b += c; const at = new URL(q.url!, "http://x"), known = [...keys.values()].find((k) => k.hash === at.searchParams.get("key"));
    if (at.pathname === "/key/generate") { const k = JSON.parse(b); keys.set(k.key, { ...k, spend: 0, hash: createHash("sha256").update(k.key).digest("hex") }); }
    r.statusCode = at.pathname === "/key/info" && !known ? 404 : 200; r.setHeader("content-type", "application/json"); r.end(JSON.stringify(known ? { info: { ...known, expires: new Date(Date.now() + 86_400_000).toISOString() } } : { team_info: { max_budget: 25, spend: 3 } }));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const gateway = new LiteLLM({ key: (n: string) => path.join(dir, n) } as unknown as Home, `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  const open = (key: string, stage: string, role: string, budget_usd: number) => gateway.open(labelOf(key), { run: "r", product: "p", stage, role }, { harness: "claude-code", model: "claude-sonnet-5-6", tools: [], minutes: 15, budget_usd, text: "" });
  try {
    const builder = await open("r/build@1#1/app/1", "build", "builder", 3); keys.get(builder.key).spend = 3;
    const reviewer = await open("r/review/app/abc/1", "review", "reviewer", 1);
    assert.notEqual(reviewer.key, builder.key); assert.deepEqual([...keys.values()].map((k) => [k.max_budget, k.spend]), [[3, 3], [1, 0]]);
  } finally { server.closeAllConnections(); server.close(); }
});
