import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { BlockList } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { hostProblem, hostsIn, PLAN_CHECKS, readPlan } from "../src/engine/checks.ts";
import { loadDefinition } from "../src/engine/definition.ts";
import { isRisky } from "../src/engine/system.ts";
import type { AgentInput, Artifact, Body, Component, GateInput, Product, Stage } from "../src/engine/types.ts";
import { outside } from "../src/exit.ts";
import { WANTED } from "../src/fake/fake.ts";
import { Home } from "../src/runner/home.ts";
import { writePrompt } from "../src/runner/prompt.ts";
import { prove } from "../src/runner/review.ts";
import { keyState } from "../src/runner/key-state.ts";
import { Runner, sandboxChecks, type Parts } from "../src/runner/runner.ts";
import { noInside } from "../src/runner/sandbox.ts";
import type { TestKey } from "../src/runner/vault.ts";
import { runOf } from "../src/web/live.ts";
import { viewOf } from "../src/web/view.ts";
import { ADMIN, lab, sleep, yes } from "./lab.ts";

const component = (more: Partial<Component> = {}): Component => ({ kind: "web", repository: "r", path: ".", provides: [], uses: [], image: "", ci: "none", reruns: 1, commands: { test: "npm test", proof: "try {file}" }, env: {}, ...more });
const product = (c = component()): Product => ({ id: "p", title: "", origin: "new", merge: { by: "factory", method: "squash" }, components: { app: c } });
const RULE = { hosts: ["registry.example.org", "*.files.example.org"], files: ["a.lock"], lock: "a.lock", add: "add {names}", install: "i", folder: "/x" };
const host = (name: unknown, why: unknown = "It gives the rates") => ({ name, why });
const plan = (hosts: unknown, component = "app"): Artifact => ({ type: "plan", hash: "h", body: { phases: [{ name: "All", changes: [{ component, task: "t", hosts: hosts as never }] }] } });

test("a plan names exact public hosts, and everything else is refused with a reason", () => {
  for (const good of ["api.example.com", "a.co", "api-2.eu.example.dev", "xn--bcher-kva.example.com", "example.xn--p1ai"]) { assert.equal(hostProblem(product(), good), null, good); assert.deepEqual(hostsIn(product(), plan([host(good)])), [{ component: "app", ...host(good) }]); }
  const form = ["*.example.com", "*", "https://api.example.com", "api.example.com/v1", "api.example.com:443", "user:pass@api.example.com", "user@example.com", "1.1.1.1", "127.0.0.1", "2130706433", "0x7f.1", "0x7f000001", "127.1", "::1", "[::1]", "::ffff:10.0.0.1", "localhost", "postgres", "api.example.com.", ".example.com", "a..com", "-a.example.com", "a-.example.com", "API.example.com", "api.exämple.com", "api.example.com ", " api.example.com", "api.example.com\n", "a.com,b.com", "a.com b.com", "a_b.example.com", `${"a".repeat(64)}.com`, `${"abcdefgh.".repeat(32)}com`, "", null, 5, ["api.example.com"], {}];
  for (const bad of form) assert.match(readPlan(product(), plan([host(bad)])).problems.join(), /is not an exact host name/, JSON.stringify(bad));
  for (const bad of ["app.localhost", "printer.local", "host.docker.internal", "metadata.google.internal", "kubernetes.default.svc", "gateway.factory.svc.cluster.local", "gateway.factory", "kubernetes.default", "nas.lan", "x.home.arpa", "x.test"]) assert.match(readPlan(product(), plan([host(bad)])).problems.join(), /is not on the internet/, bad);
  for (const bad of ["registry.example.org", "a.files.example.org"]) assert.match(readPlan(product(component({ packages: RULE })), plan([host(bad)])).problems.join(), /is a package registry/);
  assert.match(readPlan(product(), plan([host("a.com", " ")])).problems.join(), /say why app needs the address a\.com/); assert.match(readPlan(product(), plan([host("a.com", undefined)])).problems.join() + readPlan(product(), plan([{ name: "a.com" }])).problems.join(), /say why/);
  assert.match(readPlan(product(), plan("a.com")).problems.join(), /must be a list/); assert.match(readPlan(product(), plan([host("a.com"), host("a.com")])).problems.join(), /twice/); assert.match(readPlan(product(), plan([null])).problems.join(), /not an exact host name/);
  assert.deepEqual(hostsIn(product(), plan([host("10.0.0.1"), host("a.com")])).map((h) => h.name), ["a.com"], "a wrong name never gets as far as a sandbox");
});
test("a plan with an address always goes to a person, who reads what it means", async () => {
  assert.equal(isRisky(readPlan(product(), plan([host("a.com")])).phases), true); assert.equal(isRisky(readPlan(product(), plan([])).phases), false);
  const look = (hosts: unknown, approval: string) => PLAN_CHECKS["plan-valid"]!({ artifact: plan(hosts), product: product(), stage: { approval } as Stage } as GateInput);
  const good = await look([host("a.com"), host("b.com")], "risky"); assert.equal(good.pass, true); assert.match(good.remarks![0]!.title, /a\.com, b\.com/); assert.match(good.remarks![0]!.text, /send anything there/);
  assert.equal((await look([], "always")).remarks, undefined); assert.equal((await look([], "never")).pass, true);
  const never = await look([host("a.com")], "never"); assert.equal(never.pass, false); assert.match(never.detail!, /nobody approves plans/);
});
test("the agents are told what is open, and how to ask for more", () => {
  const input = (more: object) => ({ output: "plan", stage: "plan", product: product(component({ packages: RULE })), component: null, phase: null, feature: {}, earlier: {}, previous: null, feedback: null, context: { notes: [] }, settings: { text: "" }, allow_hosts: ["open.example.com"], ...more }) as unknown as AgentInput;
  assert.match(writePrompt(input({})), /Do not list these.*open\.example\.com, registry\.example\.org/); assert.match(writePrompt(input({})), /"hosts": \[/);
  const build = { output: "change", component: "app", phase: readPlan(product(), plan([host("a.com")])).phases[0], allow_hosts: ["open.example.com", "a.com"] };
  for (const text of [writePrompt(input(build)), writePrompt(input({ ...build, review: { base: "", patch: "", reading: { deep: [], normal: [], light: [], none: [], known: [] } } }))]) assert.match(text, /closed here, except for these addresses, and only over HTTPS: open\.example\.com, a\.com \(It gives the rates\)/);
  assert.match(writePrompt(input(build)), /cannot open any other address.*say in your summary which one/);
  assert.match(writePrompt(input({ ...build, allow_hosts: [], phase: readPlan(product(), plan([])).phases[0] })), /There is no internet here\./);
});
test("the agent, the tests and the proofs of a review get the addresses, and hidden tests get none", async () => {
  const opened: { label: string; hosts: string[] }[] = [], c = component({ start: { command: "x", port: 3000, ready: "/", seconds: 1, values: {}, about: "" } }), home = new Home(mkdtempSync(path.join(tmpdir(), "factory-hosts-"))); home.prepare();
  const parts = { home, sandboxes: { find: async () => null, create: async (label: string, o: { hosts: string[] }) => { opened.push({ label, hosts: o.hosts }); throw new Error("enough"); } }, gatewayHost: async () => "10.0.0.1", repos: { head: async () => "b" }, gateway: { open: async () => ({ key: "k" }), way: () => ({ models: "", ports: [4000] }), revoke: async () => {} } } as unknown as Parts;
  const reach = ["a.com"], base = { product: product(c), component: "app", allow_hosts: reach, stage: { output: "change" }, artifact: { type: "change", hash: "h", body: { base: "b", patch: "p", version: "v" } }, earlier: {}, failed: [], requirements: { type: "requirements", hash: "r", body: WANTED } };
  const checks = sandboxChecks(parts), gate = (key: string, run: string | null = null) => ({ ...base, key: `run/build@1#1/app/1/${key}`, run }) as unknown as GateInput;
  await assert.rejects(new Runner(parts).work({ run: "run", key: "run/build@1#1/app/1", stage: "build", output: "change", role: "builder", settings: { harness: "claude-code", minutes: 1 }, allow_hosts: reach, product: product(c), component: "app", phase: null, previous: null } as unknown as AgentInput), /enough/);
  await assert.rejects(checks.command!(gate("tests", "test")), /enough/);
  await assert.rejects(prove(parts, { key: "k", product: product(c), component: "app", base: "b", patch: "p", request: "", task: "", hosts: reach }, [{ title: "t", file: "", line: 0, why: "", kind: "security", impact: "normal", quote: "", test: { path: "a.test", proof: "", control: "" } }]), /enough/);
  await assert.rejects(checks["hidden-tests"]!(gate("hidden-tests")), /enough/);
  assert.deepEqual(opened.map((o) => o.hosts), [reach, reach, reach, []]);
});
test("in Docker's own fence every address on the inside is closed, except those allowed by number", () => {
  const closed = (keep: string[]) => { const list = new BlockList(); for (const { target } of noInside(keep)) { const [net, bits] = target.split("/"); list.addSubnet(net!, Number(bits), net!.includes(":") ? "ipv6" : "ipv4"); } return (ip: string) => list.check(ip); };
  const all = ["10.0.0.1", "172.17.0.3", "172.17.0.5", "172.31.255.255", "192.168.1.1", "127.0.0.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "240.0.0.1"];
  for (const ip of all) { assert.ok(closed([])(ip), ip); assert.ok(!outside(ip)); } for (const ip of ["1.1.1.1", "172.32.0.1", "11.0.0.1"]) assert.ok(!closed([])(ip), ip);
  const one = closed(["172.17.0.4", "a.com"]); assert.ok(!one("172.17.0.4")); for (const ip of all) assert.ok(one(ip), ip);
  const net = closed(["10.1.0.0/16"]); assert.ok(!net("10.1.2.3")); assert.ok(net("10.2.0.1") && net("10.0.255.255"));
});

const db = { skip: ADMIN ? false : "set DATABASE_URL to run this", timeout: 120_000 };
type Lab = Awaited<ReturnType<typeof lab>>;
const it = (name: string, setup: Parameters<typeof lab>[0], fn: (l: Lab) => Promise<void>) => test(name, db, async () => { const l = await lab(setup); try { await fn(l); } finally { await l.close(); } });
const body = (hosts: Record<string, unknown[]>, phases = 1): Body => ({ phases: Array.from({ length: phases }, (_, n) => ({ name: `Part ${n + 1}`, changes: ["payments", "orders"].map((component) => ({ component, task: "Do it", ...(n === 0 && hosts[component] ? { hosts: hosts[component] } : {}) })) })) }) as unknown as Body;
/** What each piece of work could reach: agents and checks, by stage and component. */
const reached = async (l: Lab, run: string) => ({
  agents: Object.fromEntries(l.calls().filter((c) => c.input.run === run).map((c) => [`${c.input.stage}${c.input.phase ? ` ${c.input.phase.name}` : ""} ${c.input.component ?? ""}`.trim(), c.input.allow_hosts])),
  checks: Object.fromEntries((await l.store.events(run)).filter((e) => e.type === "gate.result" && e.data.id === "reach").map((e) => [e.key.split("/")[1] ?? "", String(e.data.detail)])),
});
const watch = (d: any) => { d.allow_hosts = ["always.example.com"]; d.stages.build.gates.push({ id: "reach", check: "reach", run: null, level: "block", wait_minutes: 1, watch: false }); };

it("an approved address opens for its component in its run only, and never before the approval", { script: { plans: { one: [body({ payments: [host("a.com")] }, 2)], two: [body({ orders: [host("b.com")] })], three: [body({})] } } }, async (l) => {
  for (const run of ["one", "two", "three"]) await l.start("fix", "shop", "", watch, run); l.boot();
  const asked = await l.drive(() => null, { run: "one", until: (s) => s.state === "waiting" }); assert.equal(asked.waiting[0]!.topic, "plan#1/approval");
  await l.drive(() => null, { run: "two", until: (s) => s.state === "waiting" });
  for (const run of ["one", "two"]) assert.deepEqual((await reached(l, run)).agents, { plan: ["always.example.com"] }, "nothing is built and nothing more is open");
  // An answer to another list of addresses does not count.
  await l.store.addDecision("one", asked.waiting[0]!.topic, asked.waiting[0]!.workflow, { id: "old", decision: "approve", artifact: "0".repeat(64), by: "enrike", note: "" });
  while (!(await l.store.events("one")).some((e) => e.type === "decision.refused")) await new Promise((r) => setTimeout(r, 20));
  for (const run of ["one", "two", "three"]) assert.equal((await l.drive(yes, { run })).state, "finished");
  const all = ["always.example.com"], a = [...all, "a.com"], b = [...all, "b.com"];
  const one = await reached(l, "one"), two = await reached(l, "two"), three = await reached(l, "three");
  for (const part of ["Part 1", "Part 2"]) { assert.deepEqual(one.agents[`build ${part} payments`], a, part); assert.deepEqual(one.agents[`build ${part} orders`], all, part); }
  assert.deepEqual(one.checks, { payments: a.join(" "), orders: all.join(" ") });
  assert.deepEqual([two.agents["build Part 1 payments"], two.agents["build Part 1 orders"]], [all, b]); assert.deepEqual(two.checks, { payments: all.join(" "), orders: b.join(" ") });
  for (const x of [...Object.values(three.agents), ...Object.values(three.checks).map((t) => t.split(" "))]) assert.deepEqual(x, all);
  const said = (run: string) => l.store.events(run).then((e) => e.filter((x) => x.type === "decision.made").map((x) => x.data.opens ?? null));
  assert.deepEqual((await said("one"))[0], [{ component: "payments", ...host("a.com") }], "the record of the run says what was opened, and why"); assert.ok((await said("one")).slice(1).every((x) => x === null)); assert.ok((await said("three")).every((x) => x === null));
});
it("a changed list needs a new approval, and only the approved list opens", { script: { plans: { run: [body({ payments: [host("a.com"), host("c.com")] }), body({ payments: [host("b.com")] })] } } }, async (l) => {
  await l.start("fix", "shop", "", watch); l.boot(); const plans: string[] = [];
  assert.equal((await l.drive((w) => { if (!w.topic.startsWith("plan")) return yes(); plans.push(w.artifact); return plans.length === 1 ? { decision: "changes", note: "Use the other service" } : yes(); })).state, "finished");
  assert.equal(new Set(plans).size, 2); assert.deepEqual((await reached(l, "run")).agents["build Part 1 payments"], ["always.example.com", "b.com"]);
});
it("a plan with a wrong address goes back to the planner before a person sees it", { script: { plans: { run: [body({ payments: [host("*.a.com")] }), body({ payments: [host("a.com")] })] } } }, async (l) => {
  await l.start("fix", "shop"); l.boot(); await l.drive(() => null, { until: (s) => s.state === "waiting" });
  const made = l.calls().filter((c) => c.input.stage === "plan"); assert.equal(made.length, 2); assert.match(made[1]!.input.feedback, /"\*\.a\.com" is not an exact host name/);
});
it("an engine that is killed around the approval opens the same addresses", { crashes: "waiting plan|decided plan|decision sent plan|agent (before|recorded) build", script: { plans: { run: [body({ payments: [host("a.com")] })] } } }, async (l) => {
  await l.start("fix", "shop", "", watch); l.boot(); assert.equal((await l.drive(yes)).state, "finished"); assert.ok(l.starts() > 3);
  const { agents, checks } = await reached(l, "run"); assert.deepEqual(agents["build Part 1 payments"], ["always.example.com", "a.com"]); assert.deepEqual(agents["build Part 1 orders"], ["always.example.com"]); assert.equal(checks.payments, "always.example.com a.com");
  assert.equal((await l.store.events("run")).filter((e) => e.type === "decision.made" && e.data.opens).length, 1);
});
const RULED = (name: string) => ({ name, variable: "EXAMPLE_API_KEY", header: "authorization: Bearer {key}", requests: [`GET /v1/${name.toLowerCase()}`], most: 5 });
it("a test key goes only to the builder and the tests of its component, as the approved version of the plan says", { script: { plans: { run: [body({ payments: [{ ...host("a.com"), key: RULED("FIRST_KEY") }] }), body({ payments: [{ ...host("b.com"), key: RULED("SECOND_KEY") }] })] } } }, async (l) => {
  const old = process.env.FACTORY_ISOLATION; process.env.FACTORY_ISOLATION = "gvisor"; await l.start("fix", "shop", "", watch); try { l.boot(); } finally { if (old === undefined) delete process.env.FACTORY_ISOLATION; else process.env.FACTORY_ISOLATION = old; }
  // While a person reads the plan, the engine looks whether the key is saved.
  let plans = 0; assert.equal((await l.drive(() => null, { until: (s) => s.state === "waiting" })).state, "waiting"); assert.deepEqual(await l.store.keysWanted(), [{ product: "shop", name: "FIRST_KEY", address: "a.com" }]);
  const there: Record<string, TestKey> = {}, state = async (want: string) => { for (let n = 0; n < 100; n++) { const s = await l.store.keyStates("shop"); if (s[0]?.state === want) return s; await sleep(20); } return l.store.keyStates("shop"); }, look = keyState({ store: l.store, read: async (_, n) => there[n] ?? null, pollMs: 20 });
  try {
    assert.equal((await state("missing"))[0]?.state, "missing"); there.FIRST_KEY = { value: "made-up-key-0123", address: "other.com", version: 1, at: "" }; assert.equal((await state("elsewhere"))[0]?.state, "elsewhere"); there.FIRST_KEY.address = "a.com"; assert.equal((await state("saved"))[0]?.state, "saved");
  } finally { await look.stop(); }
  assert.ok(!JSON.stringify((await l.store.pool.query("SELECT * FROM factory.product_keys")).rows).includes("made-up-key"));
  assert.equal((await l.drive((w) => (w.topic.startsWith("plan") && ++plans === 1 ? { decision: "changes", note: "Use the other service" } : yes()))).state, "finished");
  const told = l.calls().filter((c) => c.input.keys?.length).map((c) => [c.input.stage, c.input.component, c.input.keys]); assert.deepEqual(told, [["build", "payments", [{ host: "b.com", ...RULED("SECOND_KEY") }]]]);
  const said = (await l.store.events("run")).filter((e) => e.type === "gate.result" && /with /.test(String(e.data.detail))); assert.ok(said.length); assert.ok(said.every((e) => e.key.includes("payments") && e.data.detail === "with SECOND_KEY at b.com"), JSON.stringify(said)); assert.equal(JSON.stringify(await reached(l, "run")).includes("with "), false, "another check gets no key");
  assert.deepEqual(await l.store.keysWanted(), [], "nobody looks for the keys of a run that has ended");
});
it("the repair of a live fault gets no test key, even if somebody approved a plan with one", { script: { plans: { run: [body({ payments: [{ ...host("a.com"), key: RULED("FIRST_KEY") }] })] } } }, async (l) => {
  const old = process.env.FACTORY_ISOLATION; process.env.FACTORY_ISOLATION = "gvisor"; await l.start("fix", "shop", "broke", (d) => { watch(d); d.features.broke = { id: "broke", product: "shop", title: "Repair it", fault: { id: "x", type: "TypeError" } }; }); try { l.boot(); } finally { if (old === undefined) delete process.env.FACTORY_ISOLATION; else process.env.FACTORY_ISOLATION = old; }
  assert.equal((await l.drive(yes)).state, "finished"); assert.ok(l.calls().some((c) => c.input.stage === "build" && c.input.component === "payments")); assert.ok(!l.calls().some((c) => c.input.keys?.length)); assert.ok(!(await l.store.events("run")).some((e) => e.type === "gate.result" && /with FIRST_KEY/.test(String(e.data.detail))));
});
test("the page shows each address with its reason next to the approve button, and later in the log", async () => {
  const { definition: d } = loadDefinition(path.resolve(import.meta.dirname, "../linkding")), artifact = plan([host("a.com", "Gives <b>rates</b>")]), at = new Date();
  const event = (key: string, type: string, data: object) => ({ run: "r", key, type, data, at }) as never, { remarks } = await PLAN_CHECKS["plan-valid"]!({ artifact, product: d.products.linkding!, stage: d.stages.plan! } as GateInput);
  const row = { id: "r", definition: "", pipeline: "change", product: "linkding", feature: "" } as never, events = [
    event("plan#1/1:agent", "agent.finished", { stage: "plan", cost_usd: 0, evidence: [], artifact }),
    event("plan#1/1:gates", "gates.finished", { stage: "plan", artifact: "h", results: [{ id: "plan-valid", level: "block", outcome: "pass", detail: "", components: [], evidence: [], remarks }] }),
    event("plan#1/approval:waiting", "waiting", { topic: "plan#1/approval", workflow: "r", why: "approval", reason: "", artifact: "h", allowed: ["approve", "changes", "stop"] }),
  ], r = runOf({ row, d, events, v: viewOf(row, d, events) }, false);
  assert.equal(r.question!.kind, "plan"); assert.ok(r.question!.answers!.includes("approve")); assert.deepEqual(r.plan![0]!.hosts, [{ component: "app", name: "a.com", why: "Gives <b>rates</b>" }]); assert.match(r.remarks![0]!.title, /a\.com/);
  const after = [...events, event("plan#1/approval:decided", "decision.made", { topic: "plan#1/approval", decision: "approve", by: "e", note: "", artifact: "h", opens: hostsIn(d.products.linkding!, artifact) })];
  assert.match(runOf({ row, d, events: after, v: viewOf(row, d, after) }, false).log.find((e) => e.tone === "person")!.detail!, /Opened for this run only:\na\.com for app: Gives/);
});
