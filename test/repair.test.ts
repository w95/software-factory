import "./tidy.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadDefinition } from "../src/engine/definition.ts";
import { AskPerson, Fault, type Definition, type GateInput } from "../src/engine/types.ts";
import { readLines } from "../src/fake/fake.ts";
import { startFault } from "../src/faults/start.ts";
import { Faults, idOf } from "../src/faults/store.ts";
import { attachDiagnosis, faultGone, repeatsFault } from "../src/runner/faults.ts";
import { Repos } from "../src/runner/git.ts";
import { Home } from "../src/runner/home.ts";
import { attachTests } from "../src/runner/review.ts";
import { labelOf, sandboxChecks } from "../src/runner/runner.ts";
import type { Box } from "../src/runner/sandbox.ts";
import { pretendGitHub } from "./github/github.ts";
import { ADMIN, lab, sleep, yes } from "./lab.ts";
import { LocalSandboxes, noGateway } from "./local-box.ts";
import { ORDERS, pretendSentry, PRIVATE } from "./pretend-sentry.ts";

const STORE = "export const firstTitle = (list) => {\n  return list[0].title;\n};\n", FILES = { "package.json": '{"name":"notes","type":"module"}\n', "src/store.mjs": STORE, "test/store.test.mjs": 'import test from "node:test";\nimport "../src/store.mjs";\ntest("loads", () => {});\n' };
const TEST = (body: string, more = "") => `import test from "node:test";\nimport assert from "node:assert/strict";\nimport { firstTitle } from "../src/store.mjs";\n${more}test("t", () => { ${body} });\n`;
const CONTROL = TEST('assert.equal(firstTitle([{ title: "a" }]), "a");'), PROOF = TEST('assert.equal(firstTitle([]), "");');
/** The product file of linkding with a tiny product in it, so the pipeline that is really used is what runs here. */
function definition(change: (d: Definition) => void = () => {}) {
  const { definition: d } = loadDefinition(path.join(import.meta.dirname, "../linkding")), p = d.products.linkding!, [id] = Object.keys(p.components);
  p.components = { app: { ...p.components[id!]!, path: ".", repository: "acme/shop", commands: { test: "node --test test/*.mjs", proof: "node --test {file}" }, env: {}, ci: "github" } };
  const app = p.components.app as any; for (const k of ["image", "packages", "start", "needs"]) delete app[k];
  app.image = null; app.provides = []; app.uses = []; p.merge = { by: "factory", method: "squash" }; for (const r of Object.values(d.roles)) r.tools = [];
  change(d); return d;
}

/** Its sandboxes stop answering at one moment of the work. */
class Losing extends LocalSandboxes {
  private when: "reading" | number; constructor(when: "reading" | number) { super(); this.when = when; }
  override async create(label: string): Promise<Box> {
    const box = await super.create(label), lost = () => { throw new Fault("The sandbox stopped answering", true); }; let tests = 0;
    return { ...box, read: async (p) => (this.when === "reading" ? lost() : box.read(p)), run: async (c, o) => (c.includes("node --test") && ++tests === this.when ? lost() : box.run(c, o)) };
  }
}
test("a sandbox that is lost while the tests of an agent are read does not make them empty", async () => {
  const gone = { read: async () => { throw new Fault("The sandbox stopped answering", true); } }, large = { read: async () => { throw new Error("too large"); } };
  const cause = () => ({ diagnosis: { test: { path: "test/a.test.mjs" } } }), review = () => ({ findings: [{ test: { number: 1, path: "a" } }] });
  await assert.rejects(attachDiagnosis(cause(), gone), Fault); await assert.rejects(attachTests(review(), gone), Fault); const body = cause() as any; await attachDiagnosis(body, large); assert.deepEqual(body.diagnosis.test, { path: "test/a.test.mjs", control: "", proof: "" });
});
test("the checks run the test themselves and refuse every test that does not show this fault", { timeout: 120_000 }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "repair-")), code = path.join(dir, "code"); for (const [f, t] of Object.entries(FILES)) { mkdirSync(path.dirname(path.join(code, f)), { recursive: true }); writeFileSync(path.join(code, f), t); }
  const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: code, encoding: "utf8" }).trim(); git("init", "-q", "-b", "main"); git("add", "-A"); git("commit", "-qm", "first");
  const home = new Home(path.join(dir, "home")); home.prepare(); const boxes = new LocalSandboxes(path.join(dir, "boxes")), parts = { home, repos: new Repos(home, dir), gateway: noGateway, sandboxes: boxes, gatewayHost: async () => "x" };
  const d = definition((x) => { x.products.linkding!.components.app!.repository = code; }), product = d.products.linkding!, base = git("rev-parse", "HEAD"); let n = 0;
  const plan = (o: { control?: string; proof?: string; path?: string; quote?: string; sure?: boolean } = {}) => ({ type: "plan", hash: "h", body: { phases: [{ name: "All", changes: [{ component: "app", task: "Repair it", contracts: {}, adopts: [] }] }], diagnosis: { sure: o.sure ?? true, cause: "An empty list", who: "Everybody", where: { component: "app", file: "src/store.mjs", quote: o.quote ?? "list[0].title" }, test: { path: o.path ?? "test/first.test.mjs", control: o.control ?? CONTROL, proof: o.proof ?? PROOF } } } });
  const input = (artifact: unknown, more: object = {}) => ({ key: `run/diagnose@1#1/-/${++n}/g`, product, feature: { id: "f", fault: { id: "x", type: "TypeError" } }, artifact, component: null, earlier: {}, failed: [], allow_hosts: [], stage: d.stages.diagnose, run: null, ...more }) as unknown as GateInput;
  const repeats = (o?: Parameters<typeof plan>[0], type = "TypeError") => repeatsFault(parts)(input(plan(o), { feature: { id: "f", fault: { id: "x", type } } })) as Promise<any>;
  const good = await repeats(); assert.equal(good.pass, true, good.detail); assert.match(good.detail, /the control passes, and the proof fails twice with TypeError/);
  for (const [what, o, why, type] of [
    ["cannot start", { proof: TEST("", 'import "./missing.mjs";\n') }, /does not repeat the fault: its test does not work/], ["is not a program", { proof: "test(" }, /its test does not work/], ["passes", { proof: CONTROL }, /its test passes/],
    ["runs nothing", { proof: "export {};\n", control: "export {};\n" }, /does not repeat the fault/], ["another failure", { proof: TEST('assert.equal(firstTitle([{ title: "a" }]), "b");') }, /fails, but not with TypeError/], ["another exception", {}, /fails, but not with RangeError/, "RangeError"],
    ["a control that fails", { control: PROOF }, /the control fails too/], ["a file that is there", { path: "test/store.test.mjs" }, /exists already/], ["invented words", { quote: "list[99].title" }, /does not hold the words/], ["not a test", { path: "src/store2.mjs" }, /must be a new test file/],
  ] as [string, object, RegExp, string?][]) { const r = await repeats(o, type); assert.equal(r.pass, false, what); assert.match(r.detail, why, what); }
  const made = boxes.made, unsure = await repeats({ sure: false }); assert.equal(unsure.pass, false); assert.equal((await repeats({ sure: false })).detail, unsure.detail, "the same words twice ask a person"); assert.equal(boxes.made, made, "a guess is not even tried");

  const patch = (files: Record<string, string>) => { for (const [f, t] of Object.entries(files)) writeFileSync(path.join(code, f), t); git("add", "-A"); const p = `${git("diff", "--cached", "--binary")}\n`; git("reset", "-q", "--hard"); return p; };
  const gone = (files: Record<string, string>) => faultGone(parts)(input({ type: "change", hash: "h", body: { version: "v", base, patch: patch(files) } }, { component: "app", earlier: { plan: plan() } })) as Promise<any>;
  const FIXED = STORE.replace("list[0].title", 'list[0]?.title ?? ""');
  const still = await gone({ "test/first.test.mjs": CONTROL }); assert.equal(still.pass, false, "a change that only makes the test agree repairs nothing"); assert.match(still.detail, /the fault is still there. The approved test fails with TypeError, as before/);
  const fixed = await gone({ "src/store.mjs": FIXED, "test/first.test.mjs": PROOF }); assert.equal(fixed.pass, true, fixed.detail); assert.deepEqual(fixed.remarks, []);
  const without = await gone({ "src/store.mjs": FIXED }); assert.equal(without.pass, true); assert.match(without.remarks[0].title, /not in the change/);
  const broken = await gone({ "src/store.mjs": "export const other = 1;\n" }); assert.equal(broken.pass, false); assert.match(broken.detail, /does not run with this change/);
  await assert.rejects(async () => faultGone(parts)(input({ type: "change", hash: "h", body: { version: "v", base, patch: "" } }, { component: "app" })), /no approved test/);

  // What is broken in the factory says nothing about the plan or the change. So it is thrown, and the engine waits with the same version.
  const ways = (which: { sandboxes: LocalSandboxes }) => [() => repeatsFault({ ...parts, ...which })(input(plan())), () => faultGone({ ...parts, ...which })(input({ type: "change", hash: "h", body: { version: "v", base, patch: patch({ "src/store.mjs": FIXED }) } }, { component: "app", earlier: { plan: plan() } }))];
  for (const [at, both] of [["reading", true], [1, true], [2, false], [3, false]] as const) for (const way of ways({ sandboxes: new Losing(at) }).slice(0, both ? 2 : 1)) await assert.rejects(async () => way(), (e: Error) => e instanceof Fault && e.lost, `${at}`);
  // The main branch itself cannot be prepared: another plan would not help. With a change in it, the change may be the reason.
  const app = product.components.app!; app.commands.setup = "echo no such tool; exit 3"; const [cause, repair] = ways({ sandboxes: boxes }); await assert.rejects(async () => cause!(), (e: Error) => e instanceof AskPerson && /main branch of app cannot be prepared.*setup failed with code 3: no such tool/s.test(e.message)); const un = (await repair!()) as any; assert.equal(un.pass, false); assert.match(un.detail, /^setup failed with code 3/); delete app.commands.setup;
  const command = app.commands.proof!; delete app.commands.proof; for (const way of ways({ sandboxes: boxes })) await assert.rejects(async () => way(), (e: Error) => e instanceof AskPerson && /no "proof" command/.test(e.message)); app.commands.proof = command;
  // After a stop a check that was cut off by a kill is only tidied up.
  const checks = sandboxChecks(parts), count = boxes.made; for (const [id, name] of [["repeats-fault", "fault"], ["fault-gone", "gone"]] as const) { const g = { ...input(plan()), stopped: async () => true }; await boxes.create(labelOf(`${name} ${g.key}`)); await assert.rejects(async () => checks[id]!(g), /stopped/); assert.equal(await boxes.find(labelOf(`${name} ${g.key}`)), null, id); } assert.equal(boxes.made, count + 2, "nothing new is opened");
  assert.deepEqual(readdirSync(boxes.dir), [], "no sandbox is left");
});

test("a fault in the live product becomes a repair that is live, and nobody described it", { skip: ADMIN ? false : "set DATABASE_URL to run this", timeout: 180_000 }, async () => {
  // The product's own pipeline. The first deployment of the repair goes wrong, and everything after it works.
  const site = { commit: "", up: true }, todo = ["break"], server = createServer((_, r) => void r.writeHead(site.up ? 200 : 502).end(site.up ? JSON.stringify({ version: site.commit }) : "")); await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const pipeline = (x: { sha: string }, report: (state: string, said?: string) => void) => { const bad = todo.shift(); report("in_progress"); setTimeout(() => { site.up = !bad; if (!bad) site.commit = x.sha; report(bad ? "failure" : "success"); }, 60); };
  const pair = generateKeyPairSync("rsa", { modulusLength: 2048 }), hub = await pretendGitHub(FILES, { ci: () => ({ ok: true, log: "fine" }), pipeline }), s = await pretendSentry(), l = await lab({ worker: "repair-worker.ts", github: hub.url });
  try {
    hub.setKey(pair.publicKey.export({ type: "spki", format: "pem" }).toString()); mkdirSync(path.join(l.dir, "home"), { recursive: true }); writeFileSync(path.join(l.dir, "home/vault.kind"), "file"); writeFileSync(path.join(l.dir, "home/github-app.json"), JSON.stringify({ id: 77, slug: "my-factory", key: pair.privateKey.export({ type: "pkcs1", format: "pem" }) }));
    const d = definition((x) => {
      x.github = hub.url; x.products.linkding!.watch = { sentry: { url: s.url, organization: "acme", project: "notes", environment: "production", secret: "SENTRY_READ_TOKEN" }, at_least: { events: 1, users: 0 }, starts: "person" };
      // The scan asks a public service about packages, and the second agent has tests of its own.
      const fix = x.stages.fix!; fix.gates = fix.gates.filter((g) => !["security-scan", "review", "packages"].includes(g.check)); x.stages.diagnose!.gates = x.stages.diagnose!.gates.filter((g) => g.check !== "packages");
      x.products.linkding!.components.app!.live = { ...x.products.linkding!.components.app!.live!, url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, minutes: 1 }; for (const [name, ids] of Object.entries(x.pipelines)) assert.equal(ids.at(-1), name === "onboard" ? "survey" : "live", "every path that changes the product puts it live");
    });
    // What is live before the repair, as an earlier run wrote it down.
    const first = (site.commit = hub.ref("main")!); await l.start("fix", "notes", "", () => {}, "before"); await l.store.append("before", "run:ended", "run.ended", { result: "finished", detail: "" });
    await l.store.claimReleases([{ id: "first", run: "before", artifact: "a", product: "linkding", component: "app", environment: "production", url: "", commit: first, previous: null }]); await l.store.markReleases(["first"], "live", "");
    await l.store.publish("v1", d); s.issues = [{ id: "7", last: Date.now() + 60_000, first: Date.now() + 50_000 }]; l.boot();
    const faults = new Faults(l.store), id = idOf("linkding", "sentry", "7"), until = async (what: string, ok: () => unknown) => { for (let k = 0; k < 1500; k++) { if (await ok()) return; await sleep(20); } throw new Error(`never: ${what}\n${l.errors()}`); };
    await until("the fault", () => faults.one(id)); const run = (await startFault(l.store, id))!;
    // The person sees the cause and the evidence before anything is built.
    await l.drive(() => null, { run, until: (x) => x.waiting.some((w) => w.why === "approval"), ms: 120_000 });
    const plan = (await l.store.events(run)).findLast((e) => e.type === "agent.finished")!.data as any; assert.match(plan.artifact.body.diagnosis.cause, /empty list/); assert.match(plan.artifact.body.diagnosis.test.proof, /firstTitle\(\[\]\)/);
    // It did not work there, so the factory went back by itself. The fault is not fixed by that.
    const back = await l.drive((w) => (w.why === "approval" ? yes() : null), { run, until: (x) => x.waiting.some((w) => w.why === "rolled back"), ms: 120_000 }); assert.equal(back.waiting[0]?.why, "rolled back", JSON.stringify(back)); assert.equal(site.commit, first); assert.deepEqual(hub.deployments.map((x) => x.task), ["deploy", "rollback"]);
    await until("merged", async () => (await faults.one(id))!.state === "merged"); await sleep(300); assert.equal((await faults.one(id))!.state, "merged");
    const status = await l.drive((w) => (w.why === "approval" ? yes() : { decision: "retry" }), { run, ms: 120_000 }); assert.equal(status.state, "finished", JSON.stringify(status));
    assert.equal(site.commit, hub.ref("main")); assert.notEqual(site.commit, first); assert.deepEqual((await l.store.releases("linkding")).map((r) => [r.run === run, r.state]), [[true, "live"], [true, "rolled_back"], [false, "replaced"]]);
    // A repair has no requirements, so no hidden test can run there. That is said, and not counted as passed.
    const looked = ((await l.store.events(run)).findLast((e) => e.type === "gates.finished")!.data.results as any[]).map((g) => [g.id, g.outcome, g.detail]); assert.deepEqual(looked.map((g) => g.slice(0, 2)), [["live-version", "pass"], ["live-tests", "skipped"]]); assert.match(looked[1]![2], /no hidden test ran on the live product/);
    const failed = (await l.store.events(run)).filter((e) => e.type === "gate.failed").map((e) => e.data.gate); assert.deepEqual(failed, ["repeats-fault", "fault-gone", "live-version"], "a test for another problem, a change that repairs nothing and a broken deployment were all stopped");
    assert.match(hub.git(["show", "main:src/store.mjs"]), /\?\.title/); assert.match(hub.git(["show", "main:test/first.test.mjs"]), /firstTitle\(\[\]\), ""/);
    await until("fixed", async () => (await faults.one(id))!.state === "fixed");
    Object.assign(s.issues[0]!, { last: Date.now() + 90_000, count: 9, release: `notes@${first}` }); await sleep(400); assert.equal((await faults.one(id))!.state, "fixed", "the version from before reported it");
    Object.assign(s.issues[0]!, { last: Date.now() + 120_000, count: 10, release: `notes@${site.commit}` }); await until("back", async () => (await faults.one(id))!.state === "back"); assert.equal(s.writes, 0);

    const prompts = readLines(path.join(l.dir, "prompts.jsonl")), [look, again, ...build] = prompts.map((p) => p.prompt as string); assert.equal(build.length, 2); assert.match(prompts[0]!.tried, /READY, if/);
    for (const p of [look!, again!]) assert.match(p, /^> .*zebra orders you/m, "marked as written by strangers");
    const out = [...build, hub.git(["log", "--all", "--format=%an %ae %s %b"]), JSON.stringify(hub.pulls), hub.git(["grep", "-h", "", "main"])].join("\n"); assert.ok(hub.pulls.length === 1);
    for (const x of ["zebra", ORDERS]) assert.ok(!out.includes(x), "what strangers wrote goes no further than the first agent");
    const all = (at: string): string[] => readdirSync(at, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? all(path.join(at, e.name)) : e.isFile() ? [readFileSync(path.join(at, e.name), "utf8")] : []));
    const kept = [out, ...all(l.dir), ...(await Promise.all((await l.store.pool.query("SELECT table_schema AS s, table_name AS t FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog', 'information_schema')")).rows.map(async ({ s: a, t }) => JSON.stringify((await l.store.pool.query(`SELECT * FROM "${a}"."${t}"`)).rows))))].join("\n");
    for (const x of PRIVATE) assert.ok(!kept.includes(x), `"${x}" was kept`);
  } finally { await l.close(); await s.close(); server.closeAllConnections(); server.close(); await hub.close(); }
});
