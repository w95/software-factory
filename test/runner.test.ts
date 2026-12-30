import test from "node:test";
import assert from "node:assert/strict";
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
