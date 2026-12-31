// Putting a change live and going back, with the real parts of the factory, a pretend GitHub and a pretend product that people use.
import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { ADMIN, lab, sleep, type Answer } from "./lab.ts";
import { pretendGitHub } from "./github/github.ts";
import type { Waiting } from "../src/engine/status.ts";
import type { Definition, LiveRule } from "../src/engine/types.ts";
import { touchesData } from "../src/releases/releases.ts";

const pair = generateKeyPairSync("rsa", { modulusLength: 2048 }), pem = pair.privateKey.export({ type: "pkcs1", format: "pem" }).toString();
const TOKEN = "live-token/with+signs=1", add = (name: string) => [{ name: `Add ${name}`, changes: [{ component: "app", task: "Greet people" }] }];
const scenario = (id: string, request: object, expect: object) => ({ id, title: `Secret greeting ${id}`, covers: ["AC-1"], steps: [{ request, expect }] });
const greets = scenario("S-1", { path: "/greet", headers: { authorization: "Token {{token}}" } }, { status: 200, body_contains: "Hello" });
const wish = (scenarios: object[]) => ({ title: "Greet", outcome: { goal: "People feel welcome", metric: { name: "Visits", source: "a count", baseline: 0, target: 1 }, review_after_days: 7 }, acceptance: [{ id: "AC-1", text: "Somebody who opens the page is greeted" }], hidden: { scenarios } });
type Does = "ok" | "fail" | "hang" | "break and fail" | "lie";
interface World { live?: Partial<LiveRule>; crashes?: boolean; scenarios?: object[]; first?: string; mayDeploy?: boolean; settings?: object; secret?: string; /** What the pipeline does with each deployment, in order. After the list it works. */ pipeline?: Does[]; }

async function world(o: World = {}) {
  const todo = [...(o.pipeline ?? [])], site = { commit: "", up: true, seen: [] as string[], asked: 0 };
  const hub = await pretendGitHub({ "src/app.js": "export const a = 1;\n", "README.md": "Shop\n" }, { mayDeploy: o.mayDeploy, pipeline: (d, report) => {
    const does = todo.shift() ?? "ok"; report("in_progress");
    setTimeout(() => { if (does === "ok") site.up = true, site.commit = d.sha; if (does === "break and fail") site.up = false; if (does === "hang") return; report(does.endsWith("fail") ? "failure" : "success", does.endsWith("fail") ? "the image could not be built" : ""); }, 60);
  } });
  hub.setKey(pair.publicKey.export({ type: "spki", format: "pem" }).toString());
  const server = createServer((q, r) => {
    site.asked++; if (q.headers.authorization) site.seen.push(q.headers.authorization);
    if (!site.up || !site.commit) return void r.writeHead(502).end("bad gateway");
    if (q.url === "/health") return void r.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ version: site.commit, status: "healthy" }));
    const code = hub.git(["show", `${site.commit}:src/app.js`]);
    if (q.headers.authorization !== `Token ${TOKEN}`) return void r.writeHead(401).end("no");
    r.writeHead(code.includes("broken") ? 500 : 200).end(code.includes("broken") ? `cannot greet ${TOKEN}` : `Hello ${TOKEN}`);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const l = await lab({ worker: "github/worker.ts", github: hub.url, phases: add(o.first ?? "one"), crashes: o.crashes, ...{ live: o.settings ?? {}, requirements: wish(o.scenarios ?? [greets]) } });
  mkdirSync(path.join(l.dir, "home"), { recursive: true });
  writeFileSync(path.join(l.dir, "home/github-app.json"), JSON.stringify({ id: 77, slug: "my-factory", key: pem })); writeFileSync(path.join(l.dir, "home/vault.kind"), "file"); writeFileSync(path.join(l.dir, "home/secrets.env"), `LIVE_TOKEN=${o.secret ?? TOKEN}\n`);
  const setup = (more: object) => { const f = path.join(l.dir, "setup.json"); writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), ...more })); };
  const begin = (id: string) => l.start("fix", "notes", "", (d: Definition) => {
    d.pipelines.fix = ["define", "plan", "build", "check", "live"]; d.github = hub.url; d.products.notes!.merge = { by: "factory", method: "squash" };
    for (const c of Object.values(d.products.notes!.components)) { Object.assign(c, { repository: "acme/shop", ci: "none", live: { environment: "production", url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, ready: "/health", version: { path: "/health", json: "version" }, minutes: 1, tests: "hidden", values: { token: "LIVE_TOKEN" }, data: [], ...o.live } }); c.start = { command: "true", port: 3000, ready: "/", seconds: 5, values: { token: "test" }, about: "" }; }
    d.stages.define = { id: "define", role: "planner", output: "requirements", per: "run", gates: [], approval: "always", effects: [], repairs: null };
    d.stages.build!.gates = [{ id: "hidden-tests", check: "hidden-tests", run: null, level: "warn", wait_minutes: 5, watch: false }]; d.stages.build!.effects = ["pull-request"];
    Object.assign(d.stages.check!, { gates: [], approval: "always", effects: ["merge"], repairs: "build" });
    d.stages.live = { id: "live", role: null, output: "release", per: "phase", approval: "never", effects: [], repairs: null, deploys: true, gates: [{ id: "live-version", check: "live-version", run: null, level: "block", wait_minutes: 120, watch: false }, { id: "live-tests", check: "live-tests", run: null, level: "block", wait_minutes: 120, watch: false }] };
  }, id);
  await begin("run"); l.boot();
  const rows = async () => (await l.store.releases()).reverse().map((r) => `${r.run} ${r.state}`), asks: Waiting[] = [];
  /** Approves what is approved before a merge, and answers the rest from the list. */
  const drive = (answers: Record<string, string | string[]> = {}, run = "run", until?: string) => { const left = Object.fromEntries(Object.entries(answers).map(([k, v]) => [k, [v].flat()])); return l.drive((w): Answer | null => { if (!asks.some((x) => x.topic === w.topic)) asks.push(w); if (w.why === "approval") return { decision: "approve" }; const d = left[w.why]?.shift(); return d ? { decision: d } : null; }, { run, ms: 200_000, until: until ? (s) => s.waiting.some((w) => w.why === until) : (s) => s.waiting.some((w) => w.why !== "approval" && !(left[w.why]?.length) && !asks.some((x) => x.topic === w.topic)) }); };
  const next = async (id: string, name: string) => { setup({ phases: add(name) }); await begin(id); };
  const events = async (type: string, run = "run") => (await l.store.events(run)).filter((e) => e.type === type).map((e) => e.data as any);
  const deployed = () => hub.deployments.map((d) => `${d.task} ${d.sha === site.commit ? "now" : "old"}`);
  return { hub, l, site, rows, drive, next, events, asks, setup, deployed, begin, end: async () => { await l.close(); server.closeAllConnections(); server.close(); await hub.close(); } };
}
type W = Awaited<ReturnType<typeof world>>;
const it = (name: string, o: World, fn: (w: W) => Promise<void>) => test(name, { skip: ADMIN ? false : "set DATABASE_URL to run this", timeout: 300_000 }, async () => { const w = await world(o); try { await fn(w); } finally { await w.end(); } });
/** One good release first, so that there is something to go back to. */
const good = async (w: W) => { const s = await w.drive(); assert.equal(s.state, "finished", JSON.stringify(s.waiting)); return w.site.commit; };

it("a good change goes live by itself, is tested there, and the next one replaces it", {}, async (w) => {
  const first = await good(w), main = w.hub.ref("main");
  assert.equal(first, main); assert.deepEqual(await w.rows(), ["run live"]);
  assert.deepEqual(w.hub.deployments.map((d) => [d.sha, d.task, d.environment, d.payload.factory]), [[main, "deploy", "production", "run/live@1#1/1/app/deploy"]]);
  const gates = (await w.events("gates.finished")).at(-1).results; assert.deepEqual(gates.map((g: any) => [g.id, g.outcome]), [["live-version", "pass"], ["live-tests", "pass"]]);
  assert.match(gates[1].detail, /1 of 1 hidden tests passed on the live product/); assert.ok(w.site.seen.includes(`Token ${TOKEN}`));
  await w.next("b", "two"); assert.equal((await w.drive({}, "b")).state, "finished");
  assert.deepEqual(await w.rows(), ["run replaced", "b live"]); assert.equal((await w.l.store.releases())[0]!.previous, first); assert.equal(w.site.commit, w.hub.ref("main"));
});
it("a broken change is taken back by itself, and nothing secret or hidden gets out", {}, async (w) => {
  const first = await good(w); await w.next("b", "broken");
  const s = await w.drive({}, "b", "rolled back");
  assert.equal(w.site.commit, first); assert.notEqual(w.hub.ref("main"), first); assert.deepEqual(w.hub.deployments.map((d) => d.task), ["deploy", "deploy", "rollback"]); assert.equal(w.hub.deployments[2].sha, first);
  assert.deepEqual(await w.rows(), ["run live", "b rolled_back"]);
  assert.match(s.waiting[0]!.reason, /went back to the version from before[\s\S]*AC-1: Somebody who opens the page is greeted/); assert.doesNotMatch(s.waiting[0]!.reason, /S-1|Secret greeting|\/greet|status 500/); assert.deepEqual(s.waiting[0]!.allowed, ["retry", "stop"]);
  const log = JSON.stringify(await w.l.store.events("b")), test = (await w.events("gates.finished", "b")).at(-1).results[1], file = readFileSync(path.join(w.l.dir, "home", test.evidence[0].path), "utf8");
  assert.match(test.remarks[0].text, /Failed twice on the live product at step 1: status 500/); assert.ok(file.includes("/greet"));
  for (const t of [log, file, w.l.errors()]) assert.ok(!t.includes(TOKEN) && !t.includes(encodeURIComponent(TOKEN)));
  assert.ok(!w.l.calls().some((c) => /\/greet|Secret greeting/.test(JSON.stringify(c))), "the agent never hears of the test");
  assert.equal((await w.drive({ "rolled back": "stop" }, "b")).state, "stopped");
  // The next change brings the broken one along, because it is still on the main branch.
  await w.next("c", "three"); const ask = await w.drive({}, "c", "release");
  assert.match(ask.waiting[0]!.reason, /also brings the change of b \([0-9a-f]{12}\), which is not live. It was taken back/); assert.equal(w.hub.deployments.length, 3, "nothing is asked for before the answer");
  assert.equal((await w.drive({ release: "stop" }, "c")).state, "stopped"); assert.deepEqual(await w.rows(), ["run live", "b rolled_back", "c dropped"]); assert.equal(w.site.commit, first);
});
it("after going back, a person can try the same change again, as a new deployment", { pipeline: ["ok", "lie", "ok", "ok"] }, async (w) => {
  const first = await good(w); await w.next("b", "two");
  assert.equal((await w.drive({ "rolled back": "retry" }, "b")).state, "finished");
  assert.deepEqual(await w.rows(), ["run live", "b rolled_back", "b live"].map((x) => x === "run live" ? "run replaced" : x)); assert.notEqual(w.site.commit, first);
  assert.deepEqual(w.hub.deployments.map((d) => d.payload.factory), ["run/live@1#1/1/app/deploy", "b/live@1#1/1/app/deploy", "b/live@1#1/1/app/rollback/1", "b/live@1#1/2/app/deploy"]);
  assert.match((await w.events("gate.failed", "b"))[0].detail, /does not run [0-9a-f]{12} after 1 minute: it answers with version [0-9a-f]{12} and not with/);
});
it("a pipeline that never ends counts as failed, and the version from before is asked for again", { pipeline: ["ok", "hang"] }, async (w) => {
  const first = await good(w); await w.next("b", "two"); await w.drive({}, "b", "rolled back");
  assert.equal(w.site.commit, first); assert.deepEqual(w.hub.deployments.map((d) => d.task), ["deploy", "deploy", "rollback"]);
  assert.match((await w.events("gate.failed", "b"))[0].detail, /is still putting/);
});
it("a pipeline that gives up while the old version still answers needs no way back", { pipeline: ["ok", "fail"] }, async (w) => {
  const first = await good(w); await w.next("b", "two"); const s = await w.drive({}, "b", "rolled back");
  assert.equal(w.site.commit, first); assert.deepEqual(w.hub.deployments.map((d) => d.task), ["deploy", "deploy"]); assert.match(s.waiting[0]!.reason, /never went live[\s\S]*the image could not be built/);
  assert.deepEqual(await w.rows(), ["run live", "b rolled_back"]);
});
it("when going back fails, a person is told loudly, and can try it again", { pipeline: ["ok", "break and fail", "fail"] }, async (w) => {
  const first = await good(w); await w.next("b", "two"); const s = await w.drive({}, "b", "rollback failed");
  assert.match(s.waiting[0]!.reason, /^GOING BACK FAILED. The product may be down[\s\S]*does not say which version runs: \/health answers with 502/); assert.deepEqual(await w.rows(), ["run live", "b held"]);
  assert.equal((await w.drive({ "rollback failed": "rollback", "rolled back": "stop" }, "b")).state, "stopped"); assert.equal(w.site.commit, first); assert.equal(w.site.up, true);
  assert.deepEqual(w.hub.deployments.map((d) => d.task), ["deploy", "deploy", "rollback", "rollback"]); assert.deepEqual(await w.rows(), ["run live", "b rolled_back"]);
});
it("the first release has nothing to go back to, so a person decides", { first: "broken" }, async (w) => {
  const s = await w.drive({}, "run", "release failed");
  assert.match(s.waiting[0]!.reason, /no earlier version that was proven live/); assert.deepEqual(s.waiting[0]!.allowed, ["retry", "stop"]); assert.deepEqual(await w.rows(), ["run held"]);
  assert.equal((await w.drive({ "release failed": "stop" })).state, "stopped"); assert.deepEqual(await w.rows(), ["run failed"]); assert.equal(w.hub.deployments.length, 1);
});
it("a change of stored data is never taken back without a person", { live: { data: ["src/**"] } }, async (w) => {
  const first = await good(w); await w.next("b", "broken"); const s = await w.drive({}, "b", "release failed");
  assert.match(s.waiting[0]!.reason, /changes stored data \(src\/app.js\)/); assert.deepEqual(s.waiting[0]!.allowed, ["rollback", "retry", "stop"]); assert.notEqual(w.site.commit, first); assert.equal(w.hub.deployments.length, 2);
  assert.equal((await w.drive({ "release failed": "rollback", "rolled back": "stop" }, "b")).state, "stopped"); assert.equal(w.site.commit, first);
});
it("one run at a time changes what is live, and an older change does not go backwards", { settings: { minuteMs: 20_000 }, pipeline: ["ok", "hang"] }, async (w) => {
  await good(w); await w.next("b", "two"); const b = w.drive({}, "b", "release failed").catch(() => null);
  const until = async (what: string, fn: () => unknown) => { for (let n = 0; n < 1000; n++) { if (await fn()) return; await sleep(20); } throw new Error(`never happened: ${what}\n${w.l.errors()}`); };
  await until("b deploys", () => w.hub.deployments.length === 2); await w.next("c", "three");
  const c = w.drive({}, "c"); await until("c waits", async () => (await w.events("release.waiting", "c")).some((e) => /^b is changing what is live/.test(e.detail))); assert.equal(w.hub.deployments.length, 2);
  // The pipeline of b was only slow.
  const d = w.hub.deployments[1]; w.site.commit = d.sha; d.statuses.push({ id: 9999, state: "success" });
  assert.equal((await c).state, "finished"); await b; assert.equal(w.site.commit, w.hub.ref("main")); assert.deepEqual(await w.rows(), ["run replaced", "b replaced", "c live"]);
});
it("a change that is live already with a newer one is tested and not deployed again", {}, async (w) => {
  await w.drive({}, "run", "approval"); assert.equal((await w.drive()).state, "finished");
  const store = w.l.store, now = w.site.commit; await w.next("b", "two"); assert.equal((await w.drive({}, "b")).state, "finished");
  // As if the newer one had gone live first: the older commit is asked for once more.
  const newer = w.site.commit; await store.pool.query("INSERT INTO factory.events (run, key, type, data) SELECT 'b', 'later', 'note', '{}'"); assert.notEqual(newer, now);
  const { LiveReleases } = await import("../src/releases/releases.ts"), { GitHub } = await import("../src/git-host/github.ts"), { Home } = await import("../src/runner/home.ts"), { Repos } = await import("../src/runner/git.ts");
  const home = new Home(path.join(w.l.dir, "home")), host = new GitHub(home, w.hub.url), r = new LiveReleases(store, host, new Repos(home, w.l.dir, w.hub.url, (x) => host.login(x, "read")), home, { lookMs: 1 }), product = (await store.definition("b")).products.notes!;
  const got = await r.begin({ key: "again", run: "b", product, artifact: "x", components: [{ component: "app", commit: now }], requirements: null }, null) as any;
  assert.equal(got.parts[0].included, true); assert.equal(got.parts[0].previous, newer); assert.equal(await r.settled(product, "b", got.parts[0], "previous"), null);
  await r.mark(got.parts, "included", ""); assert.deepEqual(await w.rows(), ["run replaced", "b live", "b included"]); assert.equal(w.hub.deployments.length, 2);
});
it("without the permission or the login for the tests, nothing is deployed, and the answer says what to do", { mayDeploy: false }, async (w) => {
  const s = await w.drive({}, "run", "release blocked");
  assert.match(s.waiting[0]!.reason, /may not deploy acme\/shop yet[\s\S]*set Deployments to "Read and write"/); assert.deepEqual(await w.rows(), []); assert.match(w.hub.git(["show", "main:src/app.js"]), /one/, "an older app still merges");
});
it("a value that is missing is never a pass", { secret: "short" }, async (w) => {
  const s = await w.drive({}, "run", "release blocked"); assert.match(s.waiting[0]!.reason, /no hidden test could run there. The vault has no value of at least 8 characters for LIVE_TOKEN/); assert.equal(w.hub.deployments.length, 0);
});
it("a test without its value is named as not tried", { scenarios: [scenario("S-1", { path: "/health" }, { status: 200 }), scenario("S-2", { path: "/greet", headers: { authorization: "Token {{token}}" } }, { status: 200 })], live: { values: {} } }, async (w) => {
  await good(w); const r = (await w.events("gates.finished")).at(-1).results[1]; assert.match(r.detail, /1 of 2 hidden tests passed[\s\S]*1 could not be tried/); assert.match(r.remarks[0].title, /Not tried on the live product: S-2/); assert.match(r.remarks[0].text, /Not tried does not mean passed/);
});
it("a test that failed before the merge, and that a person accepted, takes nothing back", {}, async (w) => {
  await good(w); w.setup({ failsBefore: ["S-1"] }); await w.next("b", "broken"); assert.equal((await w.drive({}, "b")).state, "finished");
  const r = (await w.events("gates.finished", "b")).at(-1).results[1]; assert.equal(r.outcome, "skipped"); assert.match(r.detail, /nothing new is proven/); assert.deepEqual(await w.rows(), ["run replaced", "b live"]);
});
it("killed at every risky point, there is one deployment and one way back", { crashes: true }, async (w) => {
  const first = await good(w); await w.next("b", "broken"); assert.equal((await w.drive({ "rolled back": "stop" }, "b")).state, "stopped");
  const points = readFileSync(path.join(w.l.dir, "crashes.txt"), "utf8");
  for (const p of ["release taken live@1#1/1", "asked for deploy", "asked for rollback", "release marked live@1#1/1", "effect after b/live@1#1/1/app/deploy", "effect after b/live@1#1/1/app/rollback/1"]) assert.ok(points.includes(p), p);
  assert.deepEqual(w.hub.deployments.map((d) => d.task), ["deploy", "deploy", "rollback"]); assert.equal(w.site.commit, first); assert.deepEqual(await w.rows(), ["run live", "b rolled_back"]);
});
test("which files change stored data", () => {
  const rule = (data: string[]) => ({ data }) as unknown as LiveRule, files = ["api/bookmarks/migrations/0056_x.py", "api/bookmarks/migrations/old/1.py", "api/bookmarks/models.py", "web/bookmarks/migrations/1.py", "api/schema.sql"];
  assert.deepEqual(touchesData(rule(["bookmarks/migrations/**"]), "api", files), files.slice(0, 2)); assert.deepEqual(touchesData(rule(["**/migrations/*.py", "schema.sql"]), "api/", files), [files[0], files[4]]); assert.deepEqual(touchesData(rule(["*.sql"]), ".", files), []); assert.deepEqual(touchesData(rule([]), ".", files), []);
});
