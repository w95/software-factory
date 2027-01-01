import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { keysIn, PLAN_CHECKS, readPlan } from "../src/engine/checks.ts";
import { covers, keysOff } from "../src/engine/keys.ts";
import { hashOf } from "../src/engine/hash.ts";
import { AgentError, AskPerson, Fault, NotYet, type AgentInput, type Artifact, type Component, type GateInput, type KeyUse, type Product, type Stage } from "../src/engine/types.ts";
import { makePass } from "../src/exit.ts";
import type { ModelGateway } from "../src/runner/gateway.ts";
import type { Repos } from "../src/runner/git.ts";
import { changeChecks } from "../src/runner/checks.ts";
import { Home } from "../src/runner/home.ts";
import { Loans } from "../src/runner/loans.ts";
import { writePrompt } from "../src/runner/prompt.ts";
import { labelOf, Runner, sandboxChecks, type Parts } from "../src/runner/runner.ts";
import type { Box, Sandboxes } from "../src/runner/sandbox.ts";
import { ENGINE_POLICY, type TestKey } from "../src/runner/vault.ts";
import { testKeys } from "../src/test-keys.ts";
import type { SavedKey } from "../src/engine/store.ts";
import { runOf } from "../src/web/live.ts";
import { viewOf } from "../src/web/view.ts";
import { EXIT, HOLDER, HOST, KEY, status, world, type Answer, type World } from "./exit-world.ts";
import { Outside, parts as outside, type Doing } from "./lost-lab.ts";

const component = (more: Partial<Component> = {}): Component => ({ kind: "web", repository: "r", path: ".", provides: [], uses: [], image: "", ci: "none", reruns: 1, commands: { test: "npm test" }, env: {}, ...more });
const product = (c = component()): Product => ({ id: "shop", title: "Shop", origin: "new", merge: { by: "factory", method: "squash" }, components: { app: c, other: component() } });
const RULE = { name: "EXAMPLE_TEST_KEY", variable: "EXAMPLE_API_KEY", header: "authorization: Bearer {key}", requests: ["GET /v1/orders", "GET /v1/orders/*"], most: 20 };
const plan = (key: unknown, c = "app", host = HOST): Artifact => { const body = { phases: [{ name: "All", changes: [{ component: c, task: "t", hosts: [{ name: host, why: "Orders", key }] as never }] }] }; return { type: "plan", hash: hashOf(body), body }; };
const use: KeyUse = { host: HOST, ...RULE };
const gvisor = async <T>(run: () => Promise<T> | T): Promise<T> => { const old = [process.env.FACTORY_ISOLATION, process.env.FACTORY_VAULT]; process.env.FACTORY_ISOLATION = "gvisor"; delete process.env.FACTORY_VAULT; try { return await run(); } finally { for (const [n, v] of [["FACTORY_ISOLATION", old[0]], ["FACTORY_VAULT", old[1]]] as const) if (v === undefined) delete process.env[n]; else process.env[n] = v; } };
const wrong = (key: unknown, c = component()) => readPlan(product(c), plan(key)).problems.join();

test("a plan asks for a key in one exact form, and everything else goes back with a reason", () => {
  assert.deepEqual(keysIn(product(), plan(RULE), "app"), [use]); assert.deepEqual(keysIn(product(), plan(RULE), "other"), []); assert.equal(keysIn(product(), plan({ ...RULE, most: undefined }), "app")[0]!.most, 200);
  for (const name of ["sk_test_abc123", "example", "", 5, KEY]) assert.match(wrong({ ...RULE, name }), /is not the name of a key/, String(name));
  for (const variable of ["NODE_OPTIONS", "NODE_EXTRA_CA_CERTS", "HTTPS_PROXY", "PATH", "ANTHROPIC_AUTH_TOKEN", "LD_PRELOAD", "SSL_CERT_FILE", "FACTORY_EXIT_KEY", "GIT_SSH_COMMAND", "PYTHONPATH", "NO_PROXY", "VITE_KEY"]) assert.match(wrong({ ...RULE, variable }), /the variable/, variable);
  for (const header of ["Bearer {key}", "authorization: Bearer", "authorization: {key} {key}", "authorization: {key}\r\nx: y", "authorization {key}", ["a: {key}"], `authorization: Bearer ${KEY}`]) assert.match(wrong({ ...RULE, header }), /is not one header/, String(header));
  for (const name of ["host", "cookie", "connection", "content-length", "transfer-encoding", "proxy-authorization", "upgrade", "x-forwarded-for", "range"]) assert.match(wrong({ ...RULE, header: `${name}: {key}` }), /cannot carry a key/, name);
  for (const r of ["GET /*", "/v1/orders", "* /v1/orders", "GET /v1/*x", "GET /v1/../x", "GET /v1//x", "GET /v1/%2e%2e", "GET https://a.com/v1", "get /v1", "GET /v1?x=1", "GET  /v1"]) assert.ok(wrong({ ...RULE, requests: [r] }), r);
  for (const requests of [[], "GET /v1", undefined, ["GET /v1", "GET /v1"]]) assert.ok(wrong({ ...RULE, requests })); for (const most of [0, -1, 1001, 1.5, "5", null]) assert.match(wrong({ ...RULE, most }), /whole number/);
  assert.match(wrong({ ...RULE, value: KEY }), /does not know value/); assert.ok(!wrong({ ...RULE, name: KEY }).includes("undefined")); assert.match(readPlan(product(), plan(RULE, "app", "*.example.com")).problems.join(), /not an exact host/);
  assert.equal(covers(["GET /v1/*/items"], "GET", "/v1/7/items"), true); assert.equal(covers(["GET /v1/*/items"], "GET", "/v1/7/8/items"), false); assert.equal(covers(["GET /v1/*"], "GET", "/v1"), false); assert.equal(covers(["GET /v1/*"], "GET", "/v1/a/b"), true);
});
test("a person reads what a key may do, and a factory that cannot keep it outside refuses the plan", async () => {
  const look = () => PLAN_CHECKS["plan-valid"]!({ artifact: plan(RULE), product: product(), stage: { approval: "always" } as Stage } as GateInput);
  const good = await gvisor(look); assert.equal(good.pass, true); const said = good.remarks!.map((r) => `${r.title} ${r.text}`).join("\n"); for (const w of ["EXAMPLE_TEST_KEY", HOST, "GET /v1/orders/*", "20 requests", "keys set EXAMPLE_TEST_KEY --product shop"]) assert.ok(said.includes(w), w);
  const bad = await look(); assert.equal(bad.pass, false); assert.match(bad.detail!, /does not run its sandboxes in gVisor/); assert.match(keysOff({ FACTORY_ISOLATION: "gvisor", FACTORY_VAULT: "file" })!, /need the vault/); assert.equal(keysOff({ FACTORY_ISOLATION: "gvisor" }), null);
});
test("the planner hears of keys only where they work, and prefers a stand-in", async () => {
  const input = (more: object) => ({ output: "plan", settings: { text: "", minutes: 1, budget_usd: 1 }, allow_hosts: [], product: product(), component: null, phase: null, feature: { title: "x" }, earlier: {}, previous: null, feedback: null, context: { notes: [] }, ...more }) as unknown as AgentInput;
  assert.ok(!writePrompt(input({})).includes("EXAMPLE_TEST_KEY")); const text = await gvisor(() => writePrompt(input({}))); assert.match(text, /The usual way is without: the builder writes a small stand-in/); assert.match(text, /never one that is used with real customers/);
  const build = { output: "change", component: "app", allow_hosts: [HOST], phase: { name: "All", changes: [{ component: "app", task: "t", hosts: [{ name: HOST, why: "Orders" }] }] } }, told = writePrompt(input({ ...build, keys: [use] }));
  for (const w of ["EXAMPLE_API_KEY holds only a placeholder", "must skip itself when EXAMPLE_API_KEY is not set", "GET /v1/orders", "at most 20"]) assert.ok(told.includes(w), w); assert.ok(!writePrompt(input(build)).includes("placeholder"));
});

const key = (more: Partial<TestKey> = {}): TestKey => ({ value: KEY, address: HOST, version: 1, at: "2027-01-01T00:00:00Z", ...more });
function lab(w: World, more: { renewMs?: number; patienceMs?: number } = {}) {
  const home = new Home(mkdtempSync(path.join(tmpdir(), "factory-loans-"))); home.prepare(); home.opened = { OPENROUTER_API_KEY: "the-factorys-own-key-123" };
  const vault = { keys: { EXAMPLE_TEST_KEY: key() } as Record<string, TestKey>, asked: [] as string[], away: false }, said: string[] = [];
  const make = (o: object = {}) => new Loans({ home, read: async (p, n) => { if (vault.away) throw new Error("The vault does not answer"); vault.asked.push(`${p}/${n}`); return vault.keys[n] ?? null; }, exitKey: EXIT, url: `http://127.0.0.1:${w.desk}`, renewMs: 40, rereadMs: 80, patienceMs: 300, say: (l) => said.push(l), ...more, ...o });
  return { home, vault, said, make, loans: make() };
}
const withLab = (name: string, run: (w: World, l: ReturnType<typeof lab>) => Promise<void>, answer?: Answer) => test(name, { timeout: 30_000 }, async () => { const w = await world(answer ? { answer } : {}); try { await run(w, lab(w)); } finally { w.close(); } });
const until = async (what: () => Promise<boolean> | boolean) => { for (const end = Date.now() + 5000; !(await what());) { assert.ok(Date.now() < end, "it did not happen in time"); await new Promise((ok) => setTimeout(ok, 20)); } };
const again = async (w: World, code: number) => until(async () => status(await w.ask("GET", "/v1/orders")) === code);

withLab("a key that is missing, for another address or the factory's own is not lent, and the reason says what to do", async (w, l) => {
  const no = async (k: TestKey | null, reason: RegExp) => { if (k) l.vault.keys.EXAMPLE_TEST_KEY = k; else delete l.vault.keys.EXAMPLE_TEST_KEY; await assert.rejects(l.loans.lend("one", "shop", [use]), (e) => e instanceof NotYet && reason.test(e.message) && !e.message.includes(k?.value ?? "-none-")); };
  await no(null, /not saved yet\. Save it with: npm run factory -- keys set EXAMPLE_TEST_KEY --product shop --for api\.example\.com --cluster/); await no(key({ address: "evil.example.com" }), /is for evil\.example\.com, but the approved plan uses it at api\.example\.com/);
  await no(key({ value: "the-factorys-own-key-123" }), /one of the factory's own keys/); await no(key({ value: "tiny-0" }), /shorter than/); await no(key({ value: HOLDER }), /placeholder/); await no(key({ value: "two words in here" }), /not one word/);
  l.vault.away = true; await assert.rejects(l.loans.lend("one", "shop", [use]), /cannot be read: The vault does not answer/); l.vault.away = false;
  assert.equal(status(await w.ask("GET", "/v1/orders")), 503, "nothing was lent"); l.vault.keys.EXAMPLE_TEST_KEY = key(); const loan = await l.loans.lend("one", "shop", [use]); assert.equal(status(await w.ask("GET", "/v1/orders")), 200, "a key that was just saved works without a restart"); await loan.end();
});
withLab("the list of requests is complete, and the key goes back at the end", async (w, l) => {
  const loan = await l.loans.lend("one", "shop", [use]); await w.ask("GET", "/v1/orders?secret=1"); await new Promise((ok) => setTimeout(ok, 120)); await w.ask("GET", "/v1/orders/7"); await w.ask("GET", "/v1/customers"); const { log, hide } = await loan.end(); assert.deepEqual(hide, [KEY]);
  const r = JSON.parse(log); assert.equal(r.complete, true); assert.deepEqual(r.requests.map((c: any) => `${c.method} ${c.path} ${c.answer}`), ["GET /v1/orders 200", "GET /v1/orders/7 200", "GET /v1/customers refused: the approved plan does not allow GET /v1/customers"]); assert.deepEqual(r.keys, [{ name: "EXAMPLE_TEST_KEY", address: HOST, allowed: RULE.requests, most: 20, sent: 2 }]);
  assert.ok(!log.includes(KEY)); assert.equal((await loan.end()).log, log); assert.equal(status(await w.ask("GET", "/v1/orders")), 503); await new Promise((ok) => setTimeout(ok, 100)); assert.equal(status(await w.ask("GET", "/v1/orders")), 503, "nobody lends it again"); assert.ok(!files(l.home.dir).some((t) => t.includes(KEY)));
});
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : [readFileSync(path.join(dir, e.name), "latin1")]));
withLab("the way out restarts, and gets the key again with what was used already", async (w, l) => {
  const loan = await l.loans.lend("one", "shop", [{ ...use, most: 3 }]); await w.ask("GET", "/v1/orders"); await w.ask("GET", "/v1/orders"); await new Promise((ok) => setTimeout(ok, 120)); await w.restart(); await again(w, 200);
  assert.equal(status(await w.ask("GET", "/v1/orders")), 429); const r = JSON.parse((await loan.end()).log); assert.equal(r.complete, false); assert.match(r.notes[0], /restarted/); assert.equal(r.requests.filter((c: any) => c.answer === "200").length, 3); assert.equal(w.got.length, 3);
});
withLab("the engine is killed, and the next one goes on with the same loan", async (w, l) => {
  // A killed engine renews nothing and ends nothing. The next one knows only what is in the files.
  const dead = { renewMs: 60_000 }, answered = (log: string) => JSON.parse(log).requests.filter((c: any) => c.answer === "200").length;
  const killed = [await l.make(dead).lend("one", "shop", [use])]; await w.ask("GET", "/v1/orders"); const next = await l.make().lend("one", "shop", [use], true); await w.ask("GET", "/v1/orders"); const { log } = await next.end(); assert.equal(answered(log), 2); assert.equal(JSON.parse(log).complete, true);
  // All at once: the engine is killed, the vault is away, and then the way out restarts too.
  killed.push(await l.make(dead).lend("two", "shop", [use])); const ask = async () => status(await w.ask("GET", "/v1/orders", {}, "", { pass: w.pass("two") })); assert.equal(await ask(), 200); l.vault.away = true; const last = await l.make().lend("two", "shop", [use], true); assert.equal(await ask(), 200, "what was lent before goes on for two minutes at most");
  await w.restart(); assert.equal(await ask(), 503, "without the vault nobody has a key to lend"); l.vault.away = false; await until(async () => await ask() === 200); assert.equal(JSON.parse((await last.end()).log).complete, false, "what was lost is not hidden"); await Promise.all(killed.map((k) => k.end()));
});
withLab("a new sandbox for the same work can use the key, and the one before cannot any more", async (w, l) => {
  const loan = await l.loans.lend("one", "shop", [use]), from = async (from: string) => status(await w.ask("GET", "/v1/orders", {}, "", { from })); assert.equal(await from("127.0.0.1"), 200); assert.equal(await from("127.0.0.2"), 403);
  loan.moved(); await until(async () => await from("127.0.0.2") === 200); assert.equal(await from("127.0.0.1"), 403); await new Promise((ok) => setTimeout(ok, 120)); assert.equal(await from("127.0.0.1"), 403, "a renewal does not open it again"); await loan.end();
});
withLab("a key that is removed from the vault stops working during the work", async (w, l) => {
  const loan = await l.loans.lend("one", "shop", [use]); assert.equal(status(await w.ask("GET", "/v1/orders")), 200); delete l.vault.keys.EXAMPLE_TEST_KEY; await again(w, 503); assert.ok(l.said.some((s) => /not saved yet/.test(s))); l.vault.keys.EXAMPLE_TEST_KEY = key({ address: "evil.example.com" }); await new Promise((ok) => setTimeout(ok, 120)); assert.equal(status(await w.ask("GET", "/v1/orders")), 503); await loan.end();
});
test("a way out that does not answer makes the work wait, and only new work", { timeout: 30_000 }, async () => {
  const w = await world(), l = lab(w); w.close(); await assert.rejects(l.loans.lend("one", "shop", [use]), (e) => e instanceof NotYet && /way out does not answer/.test(e.message)); const loan = await l.loans.lend("one", "shop", [use], true); assert.equal(JSON.parse((await loan.end()).log).complete, false);
});

const PATCH = "diff --git a/a.js b/a.js\nindex 1111111..2222222 100644\n--- a/a.js\n+++ b/a.js\n@@ -1 +1 @@\n-1\n+process.env.EXAMPLE_API_KEY\n";
/** Sandboxes that are only files in memory. Their work sends a request as a program in a real one would. */
function rooms(w: World, work: (env: Record<string, string>, say: (way: string) => Promise<string>, box: Map<string, string>) => Promise<string>) {
  const made: { label: string; o: Parameters<Sandboxes["create"]>[1]; files: Map<string, string>; envs: Record<string, string>[] }[] = [], open = new Map<string, Box>();
  const sandboxes = { find: async (l: string) => open.get(l) ?? null, sweep: async () => {}, create: async (label: string, o: Parameters<Sandboxes["create"]>[1]) => {
    const files = new Map<string, string>(), envs: Record<string, string>[] = []; made.push({ label, o, files, envs });
    const say = (way: string) => w.ask("GET", way, {}, "", { pass: makePass(EXIT, { hosts: o.hosts, until: Date.now() + 60_000, ...(o.keys ? { loan: o.keys } : {}) }) });
    const box = { id: label, write: async (f: Record<string, string | Buffer>) => { for (const [n, t] of Object.entries(f)) files.set(n, String(t)); }, read: async (n: string) => files.get(n) ?? null, bytes: async () => null, address: async () => "", close: async () => { open.delete(label); },
      run: async (c: string, r: { env?: Record<string, string> } = {}) => { if (r.env) envs.push(r.env); if (c.includes("diff --cached")) files.set("/task/change.patch", files.get("patch") ?? PATCH); return { code: 0, output: c.includes("npm test") ? await work(r.env!, say, files) : "" }; },
      start: async (_: string, env: Record<string, string>) => { envs.push(env); files.set("/task/conversation.jsonl", await work(env, say, files)); files.set("/task/exit", "0"); } } as Box;
    open.set(label, box); return box;
  } } as Sandboxes;
  return { made, sandboxes };
}
const gateway = { open: async () => ({ key: "model-key-of-the-attempt", tools: null }), revoke: async () => {}, finalSpend: async () => 0.1, spent: async () => ({ usd: 0, calls: 0 }), trouble: async () => null, way: () => ({ ports: [4000], models: "http://g:4000", tools: "http://g:4000/mcp" }) } as unknown as ModelGateway;
const repos = { head: async () => "base", files: async () => Buffer.from("x"), touched: async () => ["a.js"] } as unknown as Repos;
const parts = (l: ReturnType<typeof lab>, sandboxes: Sandboxes): Parts => ({ home: l.home, repos, gateway, sandboxes, loans: l.loans, gatewayHost: async () => "g", pollMs: 5 });
const input = (more: object = {}) => ({ run: "r", key: "r/build/1", stage: "build", role: "builder", output: "change", settings: { harness: "claude-code", minutes: 1, budget_usd: 1, tools: [], model: "m", text: "" }, component: "app", product: product(), feature: {}, earlier: { plan: plan(RULE) }, previous: null, feedback: null, allow_hosts: [HOST], keys: [use], phase: { name: "All", changes: [{ component: "app", task: "t" }] }, context: { notes: [] }, ...more }) as unknown as AgentInput;

withLab("the builder's sandbox uses the key and never has it", async (w, l) => {
  const r = rooms(w, async (env, say) => `${JSON.stringify(env)}\n${await say("/v1/orders")}\n${await say("/v1/customers")}`), done = await new Runner(parts(l, r.sandboxes)).work(input());
  assert.equal(w.got[0]!.headers.authorization, `Bearer ${KEY}`); assert.equal(w.got.length, 1); const [s] = r.made, env = s!.envs.at(-1)!; assert.deepEqual(s!.o.keys, { id: labelOf("r/build/1"), hosts: [HOST] });
  assert.deepEqual([env.EXAMPLE_API_KEY, env.NODE_EXTRA_CA_CERTS, env.SSL_CERT_FILE, env.REQUESTS_CA_BUNDLE], [HOLDER, "/task/exit-ca.pem", "/task/exit-bundle.pem", "/task/exit-bundle.pem"]); assert.equal(s!.files.get("/task/exit-ca.pem")!.split("BEGIN").length, 2); assert.ok(s!.files.get("/task/exit-bundle.pem")!.split("BEGIN").length > 50);
  const all = [...files(l.home.dir), ...s!.files.values(), JSON.stringify([s!.o, s!.envs, done, w.said])]; assert.ok(!all.some((t) => t.includes(KEY) || t.includes(EXIT)), "the key is in no file, setting, log or evidence");
  const log = done.evidence!.find((e) => e.name === "key-requests.json")!, kept = JSON.parse(readFileSync(l.home.at(log.path), "utf8")); assert.deepEqual(kept.requests.map((c: any) => `${c.path} ${c.answer.slice(0, 7)}`), ["/v1/orders 200", "/v1/customers refused"]); assert.equal(status(await w.ask("GET", "/v1/orders", {}, "", { pass: w.pass(labelOf("r/build/1")) })), 503, "the key is back");
});
withLab("only the approved component's builder and its command checks get a key", async (w, l) => {
  const r = rooms(w, async (env, say) => `ok ${env.EXAMPLE_API_KEY} ${env.EXAMPLE_API_KEY && status(await say("/v1/orders"))}`), p = parts(l, r.sandboxes), none = await new Runner(p).work(input({ key: "r/build/2", keys: [] })); assert.ok(none.body); assert.equal(r.made[0]!.o.keys, undefined); assert.ok(!r.made[0]!.files.has("/task/exit-ca.pem")); assert.equal(r.made[0]!.envs.at(-1)!.EXAMPLE_API_KEY, undefined); assert.deepEqual(l.vault.asked, []);
  const before = w.got.length, gate = { artifact: { body: { base: "b", patch: PATCH, version: "v" } }, product: product(), component: "app", key: "r/build/1/test", run: "test", allow_hosts: [HOST], keys: [use] } as unknown as GateInput, command = sandboxChecks(p).command!;
  const good = await command(gate); assert.equal(good.pass, true); assert.equal(w.got.length, before + 1); assert.equal(w.got.at(-1)!.headers.authorization, `Bearer ${KEY}`); assert.deepEqual(good.evidence!.map((e) => e.name), ["test.txt", "key-requests.json"]); assert.match(readFileSync(l.home.at(good.evidence![0]!.path), "utf8"), new RegExp(`ok ${HOLDER} 200`));
  delete l.vault.keys.EXAMPLE_TEST_KEY; await assert.rejects(command({ ...gate, key: "r/build/1/again" }), NotYet); await assert.rejects(new Runner(p).work(input({ key: "r/build/3" })), NotYet); assert.equal(r.made.length, 2, "no sandbox and no model key are opened for work that has to wait"); await assert.rejects(new Runner({ ...p, loans: undefined } as unknown as Parts).work(input({ key: "r/build/4" })), /cannot lend one/);
});
withLab("a change that holds the key's value is not kept, should it ever get that far", async (w, l) => {
  const r = rooms(w, async (_, __, box) => { box.set("patch", PATCH.replace("process.env.EXAMPLE_API_KEY", Buffer.from(KEY).toString("base64"))); return KEY; }); await assert.rejects(new Runner(parts(l, r.sandboxes)).work(input()), /holds the value of a test key/); assert.ok(!files(l.home.dir).some((t) => t.includes(KEY) || t.includes(Buffer.from(KEY).toString("base64"))));
});
// The real runner with sandboxes that can get lost, and a run that somebody stops.
const ID = labelOf("r/build/1"), dead = { renewMs: 60_000 };
function trying(w: World, l: ReturnType<typeof lab>, doing: Doing) {
  const world = new Outside(doing), runner = new Runner({ home: l.home, ...outside(world), loans: l.loans }), said = (p: Promise<unknown>) => p.then((r) => r, (e) => e) as Promise<any>;
  return { world, work: (more: object = {}) => said(runner.work(input(more))), end: (why: string, more: object = {}) => said(runner.end(input(more), why)), /** A request from the sandbox. */ ask: async () => status(await w.ask("GET", "/v1/orders", {}, "", { pass: w.pass(ID) })), sent: (r: any) => JSON.parse(readFileSync(l.home.at(r.evidence.find((e: any) => e.name === "key-requests.json").path), "utf8")) };
}
withLab("a key goes back with a lost sandbox, and the same attempt gets it again with what is left of its requests", async (w, l) => {
  const a = trying(w, l, (x) => { x.pay(0.1); if (x.nr === 2) void a.ask().then(() => x.end("0 5")); }), first = a.work(); await until(() => a.world.spent.size > 0); assert.equal(await a.ask(), 200); a.world.lose(); const e = await first; assert.ok(e instanceof Fault && e.lost); assert.equal(await a.ask(), 503, "nothing stays lent while nobody works");
  // It begins again from nothing, so without its key it waits, and no sandbox is opened for that.
  delete l.vault.keys.EXAMPLE_TEST_KEY; assert.ok((await a.work()) instanceof NotYet); assert.equal(a.world.made.length, 1); l.vault.keys.EXAMPLE_TEST_KEY = key();
  const r = await a.work(); assert.ok(r.body, String(r)); assert.equal(a.world.made.length, 2); const log = a.sent(r); assert.equal(log.keys[0].sent, 2, "both sandboxes together"); assert.equal(log.requests.filter((c: any) => c.answer === "200").length, 2); assert.equal(await a.ask(), 503);
});
withLab("stopping a run takes the key back, also the one that a killed engine had lent", async (w, l) => {
  const a = trying(w, l, (x) => x.pay(0.1)); let stop = false; const going = a.work({ stopped: async () => stop }); await until(() => a.world.spent.size > 0); assert.equal(await a.ask(), 200); stop = true;
  const e = await going; assert.ok(e instanceof AgentError); assert.equal(e.fault, "stopped"); assert.equal(await a.ask(), 503); assert.equal(a.sent(e).requests.length, 1); assert.equal(a.world.boxes.size, 0);
  for (const gone of [false, true]) {
    // The engine is killed while its agent works. The next one hears of the stop first, and lends nothing any more.
    const l2 = lab(w), b = trying(w, l2, (x) => x.pay(0.1)), killed = trying(w, { ...l2, loans: l2.make(dead) }, () => {}); killed.world.answer = b.world.answer.bind(b.world); const old = killed.work({ settings: { ...input().settings, minutes: 0.02 } }); await until(() => b.world.spent.size > 0); assert.equal(await b.ask(), 200); if (gone) b.world.lose(); const before = l2.vault.asked.length;
    const s = await b.work({ stopped: async () => true }); assert.equal(s.fault, "stopped", String(s)); assert.equal(await b.ask(), 503, "at once, and not after two minutes"); assert.equal(b.sent(s).requests.length, 1); assert.ok(l2.vault.asked.length - before <= 1); await old;
  }
});
withLab("the last try takes the key back too, and a factory that can lend none asks a person", async (w, l) => {
  const a = trying(w, l, (x) => x.pay(0.1)), lent = await l.make(dead).lend(ID, "shop", [use]); assert.equal(await a.ask(), 200); l.home.remember(ID, { start: {} }); const e = await a.end("away for long"); assert.deepEqual([e.fault, e.message], ["person", "away for long"]); assert.equal(await a.ask(), 503); assert.equal(a.sent(e).requests.length, 1); await lent.end();
  await assert.rejects(new Runner({ ...parts(l, outside(a.world).sandboxes), loans: undefined } as unknown as Parts).work(input({ key: "r/build/9" })), AskPerson);
});
withLab("without the vault nobody can look for the key in the work, so the work waits and nothing of it is saved", async (w, l) => {
  // An engine was killed after its agent was done.
  const a = trying(w, l, () => {}), old = await l.make(dead).lend(ID, "shop", [use]); l.home.remember(ID, { start: { app: "base" } }); await a.ask(); l.vault.away = true;
  a.world.made.push(ID); a.world.boxes.set(ID, new Map([["/task/ready", "yes"], ["/task/started", ""], ["/task/env.json", "{}"], ["/task/conversation.jsonl", `it says ${KEY}`], ["/task/change.patch", PATCH], ["/task/exit", "0 5"]]));
  const e = await a.work(); assert.ok(e instanceof Fault && /cannot be read from the vault/.test(e.message), String(e)); assert.ok(!files(l.home.dir).some((t) => t.includes(KEY))); assert.equal(a.world.boxes.size, 1, "the work is still there");
  l.vault.away = false; const r = await a.work(); assert.ok(r.body, String(r)); assert.ok(!files(l.home.dir).some((t) => t.includes(KEY))); await old.end();
});
withLab("a check of a run that is stopped lends nothing", async (w, l) => {
  const r = rooms(w, async () => ""), gate = { artifact: { body: { base: "b", patch: PATCH, version: "v" } }, product: product(), component: "app", key: "r/build/1/test", run: "test", allow_hosts: [HOST], keys: [use], stopped: async () => true } as unknown as GateInput;
  await assert.rejects(async () => sandboxChecks(parts(l, r.sandboxes)).command!(gate), (e) => e instanceof AgentError && e.fault === "stopped"); assert.deepEqual([l.vault.asked, r.made], [[], []]);
});
test("a trial gets no key: its planner is told so, and is not offered one", async () => {
  const p = product(component({ at: { commit: "c", packages: [], hosts: [HOST] } })), { phases, problems } = readPlan(p, plan(RULE)); assert.match(problems.join(), /nobody approves the plan of a trial, so it gets no test key/); assert.equal(phases[0]!.changes[0]!.hosts, undefined); assert.deepEqual(keysIn(p, plan(RULE), "app"), []);
  assert.deepEqual(readPlan(p, plan(undefined)).problems, [], "the address alone was approved for the old run");
  const told = await gvisor(() => writePrompt({ output: "plan", settings: { text: "", minutes: 1, budget_usd: 1 }, allow_hosts: [], product: p, component: null, phase: null, feature: { title: "x" }, earlier: {}, previous: null, feedback: null, context: { notes: [] } } as unknown as AgentInput)); assert.ok(!told.includes("EXAMPLE_TEST_KEY"));
  const repair = await gvisor(() => writePrompt({ output: "plan", settings: { text: "", minutes: 1, budget_usd: 1 }, allow_hosts: [], product: product(), component: null, phase: null, feature: { title: "x", fault: { type: "TypeError" } }, earlier: {}, previous: null, feedback: null, context: { notes: [] } } as unknown as AgentInput)); assert.ok(!repair.includes("EXAMPLE_TEST_KEY"), "nor does the repair of a live fault");
});
test("the variable of an approved key passes the check, and a person hears that the real product needs it too", async () => {
  const look = (p: Artifact | undefined) => changeChecks["env-declared"]!({ artifact: { body: { patch: PATCH } }, component: "app", product: product(), earlier: p ? { plan: p } : {} } as unknown as GateInput);
  const ok = await look(plan(RULE)); assert.equal(ok.pass, true); assert.match(ok.remarks![0]!.title, /needs EXAMPLE_API_KEY/); assert.equal((await look(plan(RULE, "other"))).pass, false); assert.equal((await look(undefined)).pass, false);
});
test("a test key is saved only after a clear yes, for one address, and never one of the factory's own", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "factory-set-")), home = new Home(dir); writeFileSync(path.join(dir, "gateway.key"), "sk-0123456789abcdef"); const saved: unknown[] = [], out: string[] = [];
  const vault = { all: async () => ({ OPENROUTER_API_KEY: "the-factorys-own-key-123" }), readTestKey: async () => null, testKeys: async () => [], writeTestKey: async (...x: unknown[]) => { saved.push(x); } } as never;
  const set = (o: { yes?: string; value?: string; address?: string; name?: string } = {}) => testKeys({ home, vault, definition: { products: { shop: product() } } as never, product: "shop", what: "set", name: o.name ?? "EXAMPLE_TEST_KEY", address: o.address ?? HOST, say: (l) => out.push(l), ask: async (q) => { const a = [o.yes ?? "yes", o.value ?? KEY]; q.forEach((x, i) => x.check?.(a[i]!)); return a; } });
  await assert.rejects(set({ yes: "" }), /Only a test key/); await assert.rejects(set({ value: "sk-0123456789abcdef" }), /factory's own keys/); await assert.rejects(set({ value: "the-factorys-own-key-123" }), /factory's own keys/); await assert.rejects(set({ value: "sk_live_0123456789abcdef" }), /live key/); await assert.rejects(set({ value: "short" }), /shorter/); await assert.rejects(set({ address: "https://api.example.com" }), /exact host name/); await assert.rejects(set({ address: "*.example.com" }), /exact host name/); await assert.rejects(set({ name: "key" }), /not the name/); assert.deepEqual(saved, []);
  await set(); assert.deepEqual(saved, [["shop", "EXAMPLE_TEST_KEY", KEY, HOST]]); assert.ok(!out.join().includes(KEY));
});
test("a new vault and an existing one get the same rules for the engine", () => {
  const hcl = readFileSync(path.join(import.meta.dirname, "../infra/openbao/vault.hcl"), "utf8"), written = hcl.split("sys/policies/acl/engine")[1]!.split("<<-EOT\n")[1]!.split("EOT")[0]!; assert.equal(written.split("\n").map((l) => l.trim()).filter(Boolean).join("\n"), ENGINE_POLICY.trim());
  const fence = readFileSync(path.join(import.meta.dirname, "../infra/kubernetes/fence-gvisor.yaml"), "utf8"); assert.match(fence, /- \{ from: \[\{ podSelector: \{ matchLabels: \{ app: engine \} \} \}\], ports: \[\{ port: 3129 \}\] \}/); assert.equal(fence.match(/port: 3129/g)!.length, 2, "the service and the engine's rule, and no rule for sandboxes");
});
test("the page shows the key next to the approve button, whether it is saved, and how to save it", () => {
  const d = { products: { shop: product() }, pipelines: { fix: ["plan"] }, stages: { plan: { id: "plan", output: "plan", gates: [] } }, roles: {}, limits: {}, features: {} } as never, at = new Date(), artifact = plan(RULE);
  const row = { id: "r", definition: "", pipeline: "fix", product: "shop", feature: "Orders" } as never, events = [{ run: "r", seq: 1, key: "plan#1/1:agent", type: "agent.finished", data: { stage: "plan", cost_usd: 0, evidence: [], artifact }, at }] as never;
  const shown = (saved: SavedKey[] = []) => runOf({ row, d, events, v: viewOf(row, d, events) }, false, undefined, undefined, saved).plan![0]!.hosts![0]!.key;
  const { most, ...rest } = RULE, k = { ...rest, most, command: "npm run factory -- keys set EXAMPLE_TEST_KEY --product shop --for api.example.com --cluster" }; assert.deepEqual(shown(), k);
  assert.deepEqual(shown([{ product: "shop", name: RULE.name, address: HOST, state: "saved", at }]), { ...k, state: "saved" }); assert.deepEqual(shown([{ product: "shop", name: RULE.name, address: "other.com", state: "saved", at }]), k);
});
