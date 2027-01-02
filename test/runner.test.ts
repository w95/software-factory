import "./tidy.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { AgentError, AskPerson, Fault, type AgentInput, type GateInput } from "../src/engine/types.ts";
import type { ModelGateway } from "../src/runner/gateway.ts";
import type { Repos } from "../src/runner/git.ts";
import { Home } from "../src/runner/home.ts";
import { LiteLLM } from "../src/runner/litellm.ts";
import { answersIn, labelOf, Runner, sandboxChecks } from "../src/runner/runner.ts";
import { ended, within, type Sandboxes } from "../src/runner/sandbox.ts";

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

test("a key that was deleted before its agent could start is made again, and one that paid for something is not", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "factory-again-")), made: string[] = []; for (const f of ["attempt.key", "gateway.key"]) writeFileSync(path.join(dir, f), "x"); writeFileSync(path.join(dir, "gateway.json"), JSON.stringify({ month_usd: 25, servers: [] })); let spend = 0;
  const server = http.createServer(async (q, r) => {
    let b = ""; for await (const c of q) b += c; const at = new URL(q.url!, "http://x").pathname; if (at === "/key/generate") made.push(JSON.parse(b).key);
    r.setHeader("content-type", "application/json"); r.end(JSON.stringify(at === "/key/info" ? { info: { status: "deleted", deleted_at: "2027-01-01T00:00:00Z", expires: new Date(0).toISOString() } } : at === "/spend/logs/v2" ? { data: spend ? [{ request_id: "msg_1", call_type: "anthropic_messages", status: "success", spend }] : [] } : { team_info: { max_budget: 25, spend: 3 } }));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const gateway = new LiteLLM({ key: (n: string) => path.join(dir, n) } as unknown as Home, `http://127.0.0.1:${(server.address() as AddressInfo).port}`), open = () => gateway.open("a-same", { run: "r", product: "p", stage: "review", role: "reviewer" }, { harness: "claude-code", model: "claude-sonnet-5-6", tools: [], minutes: 15, budget_usd: 1, text: "" });
  try { const { key } = await open(); assert.deepEqual(made, [key]); spend = 0.4; assert.equal((await open()).key, key); assert.equal(made.length, 1, "no new money"); } finally { server.closeAllConnections(); server.close(); }
});

/** A runner whose agent was started before. "box" says what its sandbox answers now. */
function attempt(o: { read?: (f: string) => string | null; gateway?: object; /** What its sandbox answers to a command. */ run?: () => Promise<{ code: number; output: string }>; stopped?: () => Promise<boolean>; lost?: boolean; fresh?: boolean }) {
  const component = { kind: "web", repository: "r", path: ".", provides: [], uses: [], image: "", ci: "none", reruns: 1, commands: {}, env: {} }, did: string[] = [], home = new Home(mkdtempSync(path.join(tmpdir(), "factory-fault-"))); home.prepare(); if (!o.fresh) home.remember(labelOf("r/build/1"), { start: { app: "b" } });
  const files: Record<string, string> = { "/task/ready": "yes", "/task/env.json": "{}" }, box = { read: async (f: string) => files[f] ?? o.read?.(f) ?? null, start: async () => {}, run: o.run ?? (async () => { throw new Fault("The sandbox stopped answering", true); }), close: async () => { did.push("close"); } };
  const gateway = { open: async () => ({ key: "k", tools: null }), revoke: async () => { did.push("revoke"); }, finalSpend: async () => 0.4, spent: async () => ({ usd: 0, calls: 0 }), trouble: async () => null, ...o.gateway } as unknown as ModelGateway;
  const input = { run: "r", key: "r/build/1", stage: "build", role: "builder", output: "change", settings: { harness: "claude-code", minutes: 1, budget_usd: 1, tools: [], model: "m" }, component: "app", product: { id: "p", components: { app: component } }, stopped: o.stopped } as unknown as AgentInput;
  const work = () => new Runner({ home, gateway, pollMs: 1, sandboxes: { find: async () => (o.lost ? null : box) } as unknown as Sandboxes, repos: {} as Repos, gatewayHost: async () => "h" } as unknown as ConstructorParameters<typeof Runner>[0]).work(input).then(() => null, (e) => e);
  return { did, work };
}
test("a paid attempt says when the factory is to blame, and its cost is counted", async () => {
  const silent = attempt({ read: () => { throw new Fault("The sandbox stopped answering", true); } }), a = await silent.work();
  assert.ok(a instanceof Fault && a.lost, "it may answer again, so the next try decides"); assert.deepEqual(silent.did, []);
  for (const [trouble, fault] of [["the API key was not accepted (401)", "person"], ["the request was refused, for example because the account has no credit (400)", "person"], ["the model service does not work (529)", "again"]]) {
    const x = attempt({ gateway: { trouble: async () => trouble } }), e = await x.work(); assert.ok(e instanceof AgentError); assert.deepEqual([e.fault, e.cost_usd, e.message, x.did], [fault, 0.4, trouble, ["revoke", "close"]]);
  }
  const blind = await attempt({ gateway: { spent: async () => ({ usd: 0, calls: 3 }) } }).work(); assert.equal(blind.fault, "again"); assert.match(blind.message, /counts no cost/);
  const talk = (text: string) => attempt({ read: (f) => (f === "/task/exit" ? "1" : f === "/task/conversation.jsonl" ? JSON.stringify({ type: "result", result: text }) : null) }).work();
  assert.equal((await talk("API Error: Connection error.")).fault, "again"); assert.equal((await talk("I give up")).fault, "");
  const late = await attempt({ read: (f) => (f === "/task/exit" ? "124" : null) }).work(); assert.equal(late.fault, "", "the agent used its own time up");
});
test("when the cost cannot be read, or the work not collected, the attempt stays as it is and is looked at again", async () => {
  const x = attempt({ read: (f) => (f === "/task/exit" ? "124" : null), gateway: { finalSpend: async () => { throw new Error("the gateway did not answer"); } } }); const e = await x.work(); assert.ok(!(e instanceof AgentError)); assert.deepEqual(x.did, []);
  const y = attempt({ read: (f) => (f === "/task/exit" ? "0" : null) }), lost = await y.work(); assert.ok(lost instanceof Fault && lost.lost); assert.deepEqual(y.did, [], "its key and its budget stay");
  let away = 3; const z = attempt({ read: (f) => { if (f === "/task/exit" && away-- > 0) throw new Fault("away", true); return f === "/task/exit" ? "124" : null; } }); assert.match((await z.work()).message, /did not finish in 1 minutes/, "a short silence ends nothing");
});
test("a command that hangs is ended and counts against the change", () => {
  const run = (seconds: number, command: string) => spawnSync("sh", ["-c", `cd / && ${within(seconds, command)}`], { encoding: "utf8" });
  const hung = run(1, "echo 'it''s' \"on\"; sleep 30"); assert.equal(hung.status, 124); assert.equal(hung.stdout, "its on\n"); assert.equal(run(5, "exit 3").status, 3); assert.equal(run(5, "[[ a == a ]] && echo \"$PWD\"").stdout, "/\n");
  assert.deepEqual([ended(124, 900), ended(3, 900)], ["did not finish in 15 minutes", "failed with code 3"]);
});
test("a test that hangs goes to the builder, a lost sandbox does not, and a missing command goes to a person", async () => {
  const home = new Home(mkdtempSync(path.join(tmpdir(), "factory-check-"))); home.prepare(); let answer: () => { code: number; output: string } = () => ({ code: 124, output: "waiting" }), closed = 0;
  const component = { path: ".", image: "", env: {}, commands: { test: "npm test" } }, box = { write: async () => {}, run: async (c: string) => (c.includes("npm test") ? answer() : { code: 0, output: "" }), close: async () => { closed++; } };
  const checks = sandboxChecks({ home, sandboxes: { find: async () => null, create: async () => box }, repos: { files: async () => Buffer.from("") } } as any), look = (run: string) => checks.command!({ key: "r/build/1/tests", run, component: "app", product: { components: { app: component } }, artifact: { body: { base: "b", patch: "", version: "v" } }, allow_hosts: [] } as unknown as GateInput);
  const r = await look("test"); assert.equal(r.pass, false); assert.match(r.detail!, /"npm test" did not finish in 15 minutes:\nwaiting/);
  answer = () => { throw new Fault("gone", true); }; await assert.rejects(look("test"), Fault); await assert.rejects(look("lint"), AskPerson); assert.equal(closed, 2);
});
test("a person who stops the run ends the agent, its cost is counted once, and nothing stays open", async () => {
  let asks = 0; const order: string[] = [], talk = (f: string) => (f === "/task/conversation.jsonl" ? "{}" : null), run = async () => { order.push("ended"); return { code: 0, output: "" }; }, finalSpend = async () => { order.push("counted"); return 0.4; };
  const x = attempt({ stopped: async () => ++asks > 2, run, read: talk, gateway: { finalSpend } }), e = await x.work(); assert.ok(e instanceof AgentError); assert.deepEqual([e.fault, e.cost_usd, e.message, e.evidence.length], ["stopped", 0.4, "a person stopped the run", 1]);
  assert.deepEqual(order, ["ended", "counted"], "the agent asks for nothing more when its cost is read"); assert.deepEqual(x.did, ["revoke", "close"]);
  const again = await x.work(); assert.equal(again.cost_usd, 0.4); assert.deepEqual(order, ["ended", "counted"], "an engine that was killed after this does not count again"); assert.deepEqual(x.did, ["revoke", "close", "close"]);
  // An agent that cannot be ended loses its sandbox first, or the cost would never be complete.
  const stuck = attempt({ stopped: async () => true, run: async () => ({ code: 1, output: "" }), read: talk }); assert.equal((await stuck.work()).fault, "stopped"); assert.deepEqual(stuck.did, ["close", "revoke", "close"]);
});
test("after a kill, a stopped run opens nothing new, and an agent that was done keeps its result", async () => {
  const gone = attempt({ stopped: async () => true, lost: true }), a = await gone.work(); assert.deepEqual([a.fault, a.cost_usd, gone.did], ["stopped", 0.4, ["revoke"]]);
  const early = attempt({ stopped: async () => true, fresh: true }), b = await early.work(); assert.deepEqual([b.fault, b.cost_usd, early.did], ["stopped", 0, ["close", "revoke"]], "its agent never started");
  const done = attempt({ stopped: async () => true, read: (f) => (f === "/task/exit" ? "3" : null) }), c = await done.work(); assert.deepEqual([c.fault, c.cost_usd], ["", 0.4]); assert.match(c.message, /stopped with an error \(3\)/);
});
test("a check of a stopped run closes what is left of it and runs nothing", async () => {
  const home = new Home(mkdtempSync(path.join(tmpdir(), "factory-halt-"))); home.prepare(); const asked: string[] = []; let closed = 0;
  const checks = sandboxChecks({ home, sandboxes: { find: async (l: string) => { asked.push(l); return { close: async () => { closed++; } }; }, create: async () => { throw new Error("nothing may start"); } }, repos: {} } as any);
  for (const [id, kind] of [["command", "check"], ["security-scan", "check"], ["hidden-tests", "hidden"], ["prototype", "prototype"], ["design-match", "design"]] as const) { await assert.rejects(checks[id]!({ key: `r/build/1/${id}`, stopped: async () => true } as unknown as GateInput), (e: AgentError) => e.fault === "stopped"); assert.equal(asked.at(-1), labelOf(`${kind} r/build/1/${id}`)); }
  // A map opens one sandbox for each part that it names.
  await assert.rejects(checks["map-tried"]!({ key: "r/survey/1/map", stopped: async () => true, artifact: { body: { components: [{ id: "web" }, { id: "api" }] } } } as unknown as GateInput), (e: AgentError) => e.fault === "stopped"); assert.deepEqual(asked.slice(-2), ["web", "api"].map((c) => labelOf(`check r/survey/1/map ${c}`)));
  assert.equal(closed, 7);
});
test("closing a sandbox that is gone or being cleaned up is no error, and any other trouble is", async () => {
  const { isGone } = await import("../src/runner/sandbox.ts"), e = (message: string, code?: string) => Object.assign(new Error(message), code ? { error: { code } } : {});
  for (const x of [e("x", "SANDBOX_NOT_FOUND"), e("Sandbox 1 not found"), e("Sandbox deletion is already in progress.", "DOCKER::CONFLICT")]) assert.ok(isGone(x), x.message);
  for (const x of [e("fetch failed"), e("no", "UNAUTHORIZED")]) assert.ok(!isGone(x), x.message);
});
