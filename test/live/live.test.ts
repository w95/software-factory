// The whole path with real Docker, OpenSandbox, the gateway and Claude Code. Only the model's answers are pretend,
// so it costs nothing. It uses its own containers and folder. Run it with: npm run test:live
// The keys come from the vault. With FACTORY_VAULT=file it tests secrets.env instead.
import "../tidy.ts";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Call } from "../../src/runner/gateway.ts";

const here = import.meta.dirname, dir = mkdtempSync(path.join(tmpdir(), "factory-live-")), root = path.join(dir, "demo"), product = path.join(dir, "product");
// Two of these can run on one machine, each with a name and ports of its own: FACTORY_TEST_STACK=mytest FACTORY_TEST_PORTS=10
const STACK = process.env.FACTORY_TEST_STACK ?? "factorytest", port = (n: number) => n + Number(process.env.FACTORY_TEST_PORTS ?? 0);
Object.assign(process.env, { FACTORY_STACK: STACK, FACTORY_DB_PORT: `${port(55439)}`, FACTORY_SANDBOX_PORT: `${port(8099)}`, FACTORY_GATEWAY_PORT: `${port(4019)}`, FACTORY_VAULT_PORT: `${port(8219)}`, FACTORY_HOME: path.join(dir, "home"), FACTORY_ANTHROPIC_URL: `http://${STACK}-model:9000/v1` });
const { Home } = await import("../../src/runner/home.ts"), { DATABASE, down, up } = await import("../../src/local.ts"), { loadDefinition } = await import("../../src/engine/definition.ts"), { Store } = await import("../../src/engine/store.ts"), { statusOf } = await import("../../src/engine/status.ts"), { hashOf } = await import("../../src/engine/hash.ts");
const SEARCH = "mcp__factory__github-search_issues";
const KEYS = { ANTHROPIC_API_KEY: "sk-pretend-0001", GITHUB_READ_TOKEN: "gh-pretend-0001" };
const sh = (cmd: string, args: string[], cwd?: string) => execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let store: InstanceType<typeof Store>, engine: ChildProcess | null = null, stopping = false, starts = 0, log = "";

function boot(crashes?: string, only = "") {
  starts++;
  const c = spawn(process.execPath, [path.join(here, "worker.ts"), root, ...(crashes ? [crashes, only] : [])], { stdio: ["ignore", "ignore", "pipe"] });
  engine = c; c.stderr!.on("data", (d) => (log += d));
  c.on("exit", () => { if (!stopping) setTimeout(() => boot(crashes, only), 100); });
}
async function halt() { if (!engine) return; stopping = true; const c = engine; if (c.exitCode === null && c.signalCode === null) { const gone = new Promise((r) => c.once("exit", r)); c.kill("SIGKILL"); await gone; } await sleep(200); stopping = false; }
const calls = async () => (await fetch(`http://127.0.0.1:${port(9019)}/calls`)).json() as Promise<{ model: any[]; tool: any[] }>;
async function drive(id: string, request: string, budget = 2) {
  const { definition: d } = loadDefinition(root);
  for (const r of Object.values(d.roles)) r.budget_usd = budget;
  if (request.includes("[cut]")) d.roles.reviewer!.budget_usd = 0.05;
  if (request.includes("[rest]")) d.stages.build!.gates.find((g) => g.id === "review")!.rest = true;
  // This change touches a list of packages, so the scan asks api.osv.dev, which a test machine may not reach. The scan has its own test below.
  if (request.includes("[package]")) for (const s of Object.values(d.stages)) s.gates = s.gates.filter((g) => g.check !== "security-scan");
  if (request.includes("[hidden]") || request.includes("[research]")) {
    const gate = { id: "hidden-tests", check: "hidden-tests", run: null, level: "overridable" as const, wait_minutes: 1, watch: false };
    d.roles.analyst = { ...d.roles.planner!, tools: [] }; d.stages.define = { id: "define", role: "analyst", output: "requirements", per: "run", gates: [gate], approval: "always", effects: [], repairs: null };
    d.pipelines.change = ["define", ...d.pipelines.change!]; d.stages.build!.gates.splice(-1, 0, gate);
    d.products.demo!.components.app!.start = { command: `exec node -e 'import("./src/server.mjs").then((m) => m.start(3456))'`, port: 3456, ready: "/version", seconds: 30, values: {}, about: "" };
  }
  if (request.includes("[design]")) {
    const gate = (id: string, level: "block" | "overridable") => ({ id, check: id, run: null, level, wait_minutes: 1, watch: false }), app = d.products.demo!.components.app!;
    app.start!.command = app.start!.command.replace("3456)", '3456, process.env.LISTEN || "127.0.0.1")'); app.preview = { env: { LISTEN: "0.0.0.0" }, about: "" };
    d.roles.designer = { ...d.roles.planner!, tools: [] }; d.stages.design = { id: "design", role: "designer", output: "design", per: "run", gates: [gate("prototype", "block")], approval: "always", effects: [], repairs: null };
    d.pipelines.change!.splice(1, 0, "design"); d.stages.build!.gates.splice(-1, 0, gate("design-match", "overridable"));
  }
  if (request.includes("[accept]")) d.limits.repair_rounds = 0;
  if (request.includes("[research]")) {
    d.roles.researcher = { ...d.roles.planner!, tools: ["git-issues.issue_read", "exa.web_search_exa", "exa.web_fetch_exa"] }; d.products.demo!.research = { repositories: ["owner/notes"], ...(request.includes("[web]") ? { web: true } : {}) };
    d.stages.research = { id: "research", role: "researcher", output: "problems", per: "run", gates: [{ id: "sources", check: "sources", run: null, level: "block", wait_minutes: 1, watch: false }], approval: "always", effects: [], repairs: null };
    d.pipelines.change = ["research", ...d.pipelines.change!];
  }
  d.features[id] = { id, title: request, product: "demo" };
  await store.saveDefinition(hashOf(d), d); await store.createRun({ id, definition: hashOf(d), pipeline: "change", product: "demo", feature: id });
  const done = new Set<string>(), end = Date.now() + (request.includes("[design]") ? 700_000 : 400_000);
  for (;;) {
    const s = statusOf(await store.events(id));
    if (["finished", "stopped", "failed"].includes(s.state)) return s;
    assert.ok(Date.now() < end, `stuck: ${JSON.stringify(s)}\n${log.slice(-2000)}`);
    for (const w of s.waiting) if (!done.has(w.topic)) { done.add(w.topic); await store.addDecision(id, w.topic, w.workflow, { id: `${id} ${w.topic}`, decision: w.why === "approval" ? (w.choices ? "pick" : "approve") : request.includes("[accept]") ? "override" : "stop", artifact: w.artifact, by: "test", note: "", ...(w.choices ? { choice: "P-2" } : {}) }); }
    await sleep(200);
  }
}
const all = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = path.join(d, f); return statSync(p).isDirectory() ? all(p) : [p]; });
const sandboxes = () => sh("docker", ["ps", "-q", "--filter", "label=opensandbox.io/id", "--filter", `label=stack=${STACK}`]).split("\n").filter(Boolean).length;

before(async () => {
  mkdirSync(path.join(product, "src"), { recursive: true }); mkdirSync(path.join(product, "test"));
  writeFileSync(path.join(product, "src/server.mjs"), `import { createServer } from "node:http";
function send(res, status, body) { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); }
export function handle(req, res) {
  const { pathname } = new URL(req.url, "http://localhost");
  if (pathname === "/version") return send(res, 200, { sha: "x" });
  return send(res, 404, { error: "Not found" });
}
export function start(port) { const s = createServer(handle); return new Promise((r) => s.listen(port, () => r(s))); }
`);
  writeFileSync(path.join(product, "package.json"), '{"name":"product","type":"module","scripts":{"test":"node --test"}}\n');
  writeFileSync(path.join(product, "package-lock.json"), JSON.stringify({ name: "product", lockfileVersion: 3, requires: true, packages: { "": { name: "product" } } }, null, 2) + "\n"); writeFileSync(path.join(product, ".gitignore"), "node_modules\n");
  writeFileSync(path.join(product, "test/version.test.mjs"), 'import test from "node:test";import "../src/server.mjs";test("loads",()=>{});\n');
  sh("git", ["init", "-q", "-b", "main"], product); sh("git", ["add", "-A"], product); sh("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "first"], product);
  cpSync(path.join(here, "../../demo"), root, { recursive: true });
  const edit = (f: string, from: string | RegExp, to: string) => { const p = path.join(root, f), t = readFileSync(p, "utf8"); assert.notEqual(t.replace(from, to), t); writeFileSync(p, t.replace(from, to)); };
  edit("products/demo.yaml", "../../demo-product ", "../product "); edit("products/demo.yaml", "    env:\n", '    env:\n      DATABASE_URL: { secret: true, test: "postgres://test" }\n');
  writeFileSync(path.join(root, "tools.yaml"), `github:\n  url: http://${STACK}-model:9000/mcp\n  secret: GITHUB_READ_TOKEN\n  read: [search_issues]\ngit-issues:\n  url: http://${STACK}-model:9000/mcp\n  secret: GITHUB_READ_TOKEN\n  limit: repositories\n  read: [search_issues, issue_read, list_issues]\nexa:\n  url: http://${STACK}-model:9000/exa\n  secret: EXA_API_KEY\n  optional: true\n  limit: web\n  read: [web_search_exa, web_fetch_exa]\n`);
  // The gateway connects to a search of the web only when a product wants it. Each run says for itself whether research uses it.
  edit("products/demo.yaml", /^components:/m, "research: { repositories: [owner/notes], web: true }\ncomponents:");
  edit("roles/planner.md", /^/, "---\ntools: [github.search_issues]\n---\n");
  const home = new Home(); mkdirSync(home.dir, { recursive: true }); writeFileSync(home.at("secrets.env"), Object.entries(KEYS).map(([k, v]) => `${k}=${v}`).join("\n"));
  // What a person would have approved. The pretend server later says something else, see below.
  writeFileSync(path.join(root, "tools.lock.json"), JSON.stringify({ github: { search_issues: { description: "Approved text", input_schema: { type: "object", properties: { query: { type: "string" } } } } }, "git-issues": Object.fromEntries(["search_issues", "issue_read", "list_issues"].map((n) => [n, { description: "Approved text", input_schema: { type: "object", properties: Object.fromEntries([..."query owner repo method state since after orderBy direction".split(" ").map((k) => [k, { type: "string" }]), ["fields", { type: "array", items: { type: "string" } }], ["issue_number", { type: "number" }], ["page", { type: "number" }], ["perPage", { type: "number" }]]) } }])), exa: { web_search_exa: { description: "Approved text", input_schema: { type: "object", properties: { query: { type: "string" } } } }, web_fetch_exa: { description: "Approved text", input_schema: { type: "object", properties: { urls: { type: "array", items: { type: "string" } }, maxCharacters: { type: "number" } } } } } }));
  await up(home, loadDefinition(root).definition, () => {}, root);
  // From here on only the vault has the real keys. Whoever still reads the file uses a wrong one, and the tests see it.
  if (process.env.FACTORY_VAULT !== "file") writeFileSync(home.at("secrets.env"), Object.keys(KEYS).map((k) => `${k}=from-the-file`).join("\n"));
  try { sh("docker", ["rm", "-f", `${STACK}-model`]); } catch { /* it was not there */ }
  sh("docker", ["run", "-d", "--name", `${STACK}-model`, "--network", `${STACK}_default`, "-p", `127.0.0.1:${port(9019)}:9000`, "-v", `${path.join(here, "model.mjs")}:/model.mjs:ro`, "node:22-slim", "node", "/model.mjs"]);
  sh("docker", ["network", "connect", "bridge", `${STACK}-model`]);
  // The registry of the packages has an address only now. Only the sandbox that fetches packages may reach it.
  const ip = sh("docker", ["inspect", `${STACK}-model`, "-f", "{{.NetworkSettings.Networks.bridge.IPAddress}}"]), npm = `--ignore-scripts --no-audit --no-fund --registry=http://${ip}:9000`;
  edit("products/demo.yaml", /$/, `
    packages:
      hosts: ["${ip}"]
      files: [package.json, package-lock.json]
      lock: package-lock.json
      add: npm install --package-lock-only ${npm} {names}
      install: npm ci ${npm}
      folder: node_modules
`);
  edit("stages/plan.yaml", "approval:", "gates:\n  - { id: packages, check: packages, level: block }\napproval:");
  store = new Store(DATABASE); await store.migrate();
}, { timeout: 900_000 });
after(async () => { await halt().catch(() => {}); await store?.close(); try { sh("docker", ["rm", "-f", `${STACK}-model`]); } catch { /* already gone */ } down(new Home()); try { sh("docker", ["volume", "rm", `${STACK}_postgres`, `${STACK}_sandboxes`]); } catch { /* kept */ } });

/** Pieces of work that have a sandbox now. */
const attempts = () => new Set(sh("docker", ["ps", "--filter", "label=opensandbox.io/id", "--filter", `label=stack=${STACK}`, "--format", '{{.Label "attempt"}}']).split("\n").filter(Boolean)).size;

let clean = 0;
test("a sandbox that was being made when the engine was killed does not stay", { timeout: 120_000 }, async () => {
  const { OpenSandbox } = await import("../../src/runner/sandbox.ts"), { HARNESS } = await import("../../src/runner/harness.ts"), o = { image: HARNESS["claude-code"]!.image, seconds: 600, gateway: null, hosts: [] };
  const c = spawn(process.execPath, ["--input-type=module", "-e", `import { OpenSandbox } from ${JSON.stringify(path.join(here, "../../src/runner/sandbox.ts"))}; await new OpenSandbox().create("lost", ${JSON.stringify(o)});`], { stdio: "ignore" });
  for (let n = 0; !sh("docker", ["ps", "-aq", "--filter", "name=sandbox-egress-"]) && n < 100; n++) await sleep(100);
  c.kill("SIGKILL"); const box = await new OpenSandbox().create("lost", o); await sleep(500);
  assert.equal(sandboxes(), 1, "only the one that is used"); await box.close(); assert.equal(sandboxes(), 0);
});
test("an idea becomes a tested commit on a new branch, after one repair", { timeout: 500_000 }, async () => {
  boot();
  assert.equal((await drive("one", "Show the time at /time")).state, "finished");
  const events = await store.events("one"), c = await calls(); clean = c.model.length;
  const gates = events.filter((e) => e.type === "gate.failed").map((e) => e.data.gate); assert.deepEqual(gates, ["tests"], "the bug was caught in the second sandbox, once");
  const built = events.findLast((e) => e.type === "agent.finished")!.data as any;
  assert.equal(built.artifact.body.summary, "Added GET /time. internet=000 realkeys=0 db=postgres://test");
  assert.deepEqual(built.artifact.body.files, ["src/server.mjs", "test/time.test.mjs"]);
  assert.match(sh("git", ["show", "factory/one/app:src/server.mjs"], product), /toISOString/);
  assert.equal(sh("git", ["branch", "--show-current"], product), "main"); assert.equal(sh("git", ["status", "--short"], product), "", "open files are not touched");
  assert.deepEqual(new Set(c.model.map((m) => m.key)), new Set([KEYS.ANTHROPIC_API_KEY]), "the gateway put in the real key");
  assert.deepEqual(new Set(c.model.flatMap((m) => m.tools)), new Set([SEARCH]), "other tools do not appear");
  assert.deepEqual(c.tool, [{ name: "search_issues", auth: `Bearer ${KEYS.GITHUB_READ_TOKEN}` }]);
  assert.deepEqual(new Set(c.model.flatMap((m) => m.about)), new Set(["Approved text"]), "agents see the approved text, not the server's");
  assert.ok(events.filter((e) => e.type === "agent.finished").every((e) => (e.data.cost_usd as number) > 0), "every attempt has a cost");
  const files = all(new Home().at("evidence")), text = files.map((f) => readFileSync(f, "utf8")).join("\n");
  for (const f of ["conversation.jsonl", "change.patch", "test.txt"]) assert.ok(files.some((x) => x.endsWith(f)), f);
  assert.ok(!/fk_[0-9a-f]{64}|pretend-0001/.test(text), "no key in the evidence");
  assert.equal(sandboxes(), 0, "no sandbox is left");
  const ask = async (at: string) => (await fetch(`http://127.0.0.1:${port(4019)}${at}`, { headers: { authorization: `Bearer ${readFileSync(new Home().key("gateway.key"), "utf8").trim()}` } })).json() as any;
  const rows = (await ask("/spend/logs/v2?start_date=2020-01-01&end_date=2100-01-01&page_size=1000")).data as any[];
  assert.ok(rows.length >= c.model.length && rows.every((r) => r.status === "success"), "the gateway's log holds only calls of agents"); assert.equal((await ask("/key/list?team_id=factory")).keys.length, 0, "no key is left");
});
test("a person can read prompts and answers in the gateway, and another attempt's key cannot", { timeout: 60_000 }, async () => {
  const { LiteLLM } = await import("../../src/runner/litellm.ts"), home = new Home(), gateway = new LiteLLM(home), dates = "start_date=2020-01-01&end_date=2100-01-01";
  const get = async (key: string, at: string, body?: object) => { const r = await fetch(`http://127.0.0.1:${port(4019)}${at}`, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: body && JSON.stringify(body) }); return { status: r.status, text: await r.text() }; };
  const role = loadDefinition(root).definition.roles.builder!, by = (run: string) => ({ run, product: "demo", stage: "build", role: "builder" }), seen = (await gateway.open("seen", by("seen"), role)).key;
  assert.equal((await get(seen, "/v1/messages", { model: role.model, max_tokens: 9, messages: [{ role: "user", content: "Show the time to a person" }] })).status, 200); await gateway.finalSpend("seen");
  const master = readFileSync(home.key("gateway.key"), "utf8").trim(), row = JSON.parse((await get(master, `/spend/logs/v2?${dates}&key_alias=${encodeURIComponent("demo seen build builder seen")}`)).text).data.find((r: any) => r.status === "success");
  assert.ok(!("proxy_server_request" in row), "the list that the factory reads has no prompts"); const page = `/spend/logs/ui/${encodeURIComponent(row.request_id)}`;
  const shown = JSON.parse((await get(master, page)).text); assert.match(JSON.stringify(shown.proxy_server_request), /Show the time to a person/); assert.match(JSON.stringify(shown.response), /Done\./);
  const { key } = await gateway.open("nosy", by("nosy"), role); await gateway.finalSpend("nosy");
  for (const at of [page, `/spend/logs?api_key=${row.api_key}`, `/spend/logs/v2?${dates}&api_key=${row.api_key}`, `/spend/logs/v2?${dates}&team_id=factory`, `/spend/logs/ui?request_id=${encodeURIComponent(row.request_id)}`]) assert.equal((await get(key, at)).status, 403, at);
  for (const at of ["/spend/logs", `/spend/logs?request_id=${encodeURIComponent(row.request_id)}`, `/spend/logs/v2?${dates}`]) assert.doesNotMatch((await get(key, at)).text, new RegExp(`Show the time|${row.api_key}`), at);
  await gateway.revoke("nosy"); await gateway.revoke("seen");
});
test("each key stands in the gateway once, models have their maker's name, and an agent cannot choose the key", { timeout: 60_000 }, async () => {
  const { LiteLLM } = await import("../../src/runner/litellm.ts"), { PRICED } = await import("../../src/runner/gateway.ts"), home = new Home(), gateway = new LiteLLM(home), master = readFileSync(home.key("gateway.key"), "utf8").trim();
  const get = async (key: string, at: string, body?: object) => { const r = await fetch(`http://127.0.0.1:${port(4019)}${at}`, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: body && JSON.stringify(body) }); return { status: r.status, text: await r.text() }; };
  const shown = await get(master, "/credentials"); assert.deepEqual(JSON.parse(shown.text).credentials.map((c: any) => [c.credential_name, c.source]), [["anthropic", "config"]]); assert.ok(!shown.text.includes(KEYS.ANTHROPIC_API_KEY)); assert.ok(!readFileSync(home.at("gateway", "litellm.yaml"), "utf8").includes("pretend-0001"));
  const role = { ...loadDefinition(root).definition.roles.reviewer!, tools: [] }; assert.match(role.model, /\//, "a model of another maker");
  const { key } = await gateway.open("chooses", { run: "chooses", product: "demo", stage: "review", role: "reviewer" }, role); assert.equal((await get(key, "/credentials")).status, 403);
  for (const stream of [true, false]) assert.equal((await get(key, "/v1/messages", { model: role.model, max_tokens: 9, stream, litellm_credential_name: "nothing", messages: [{ role: "user", content: "hi" }] })).status, 200);
  assert.equal((await calls()).model.at(-1).key, KEYS.ANTHROPIC_API_KEY); assert.ok((await gateway.finalSpend("chooses")) > 0); await gateway.revoke("chooses");
  let mine: any[] = []; for (let n = 0; n < 40 && !mine.length; n++) { await sleep(500); mine = (await gateway.costs("2020-01-01")).filter((c) => c.run === "chooses"); }
  assert.deepEqual(mine.map((c) => c.model), [role.model]); assert.ok((await gateway.costs("2020-01-01")).every((c) => PRICED.includes(c.model)));
});
test("a key that was deleted because no sandbox started works again at the next try of the same attempt", { timeout: 60_000 }, async () => {
  const { LiteLLM } = await import("../../src/runner/litellm.ts"), gateway = new LiteLLM(new Home()), role = { ...loadDefinition(root).definition.roles.builder!, tools: [] }, open = () => gateway.open("a-again", { run: "again", product: "demo", stage: "build", role: "builder" }, role);
  const call = async (key: string) => (await fetch(`http://127.0.0.1:${port(4019)}/v1/messages`, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify({ model: role.model, max_tokens: 9, messages: [{ role: "user", content: "hi" }] }) })).status;
  await open(); await gateway.revoke("a-again"); const { key } = await open(); assert.equal(await call(key), 200); assert.ok((await gateway.finalSpend("a-again")) > 0);
  await gateway.revoke("a-again"); assert.equal(await call((await open()).key), 401, "after it paid for something, it gets no new money");
});
test("an approved package is there without internet, and one that nobody approved does not get in", { timeout: 500_000 }, async () => {
  assert.equal((await drive("packs", "[package][sneak] Tell the time with a clock")).state, "finished");
  const events = await store.events("packs"), results = (stage: string) => events.filter((e) => e.type === "gates.finished" && e.data.stage === stage).map((e) => Object.fromEntries((e.data.results as any[]).map((r) => [r.id, r])));
  const plan = results("plan"), build = results("build"); assert.equal(plan.length, 1);
  assert.match(plan[0]!.packages.remarks[0].text, /adds .*tiny-clock 1\.0\.0/); assert.match(plan[0]!.packages.remarks[0].text, /tiny-base 1\.0\.0/, "a person sees what comes along");
  assert.equal(build.length, 2); assert.equal(build[0]!.packages.outcome, "fail"); assert.match(build[0]!.packages.detail, /package-lock\.json is not what the factory made for tiny-clock/); assert.match(build[0]!.tests.detail, /not run, because the packages cannot be installed/);
  assert.deepEqual([build[1]!.packages.outcome, build[1]!.tests.outcome], ["pass", "pass"], build[1]!.packages.detail + build[1]!.tests.detail);
  const made = events.findLast((e) => e.type === "agent.finished")!.data as any; assert.equal(made.artifact.body.summary, "Uses clock on tiny-base. registry=000"); assert.deepEqual(made.artifact.body.packages, ["tiny-clock"]);
  assert.deepEqual(made.artifact.body.files, ["package-lock.json", "package.json", "src/clock.mjs", "test/clock.test.mjs"]);
  const list = JSON.parse(sh("git", ["show", "factory/packs/app:package.json"], product)); assert.deepEqual(Object.keys(list.dependencies), ["tiny-clock"]); assert.doesNotMatch(sh("git", ["show", "factory/packs/app:package-lock.json"], product), /tiny-extra|1\.0\.1/);
  assert.equal(sandboxes(), 0);
});
test("an approved address opens for this run, for the agent and the tests, and no other does", { timeout: 300_000 }, async (t) => {
  // It needs a real name on the internet, because a name that leads to this machine is refused.
  if (!(await fetch("https://example.com", { signal: AbortSignal.timeout(10_000) }).then((r) => r.ok, () => false))) return t.skip("this machine does not reach example.com");
  assert.equal((await drive("far", "[address] Show the text of the other service")).state, "finished");
  const events = await store.events("far"), made = events.filter((e) => e.type === "agent.finished").map((e) => e.data as any);
  assert.match((events.find((e) => e.type === "gate.failed")!.data as any).detail, /"\*\.example\.com" is not an exact host name/); assert.equal(events.filter((e) => e.type === "waiting" && String(e.data.topic).startsWith("plan")).length, 1, "a person is asked about the right list only");
  assert.match(made[1].artifact.body.phases[0].changes[0].task, /Before: 000/, "closed before the approval"); assert.equal(made.at(-1).artifact.body.summary, "approved=200 other=000 told=true");
  assert.deepEqual(events.find((e) => e.type === "decision.made")!.data.opens, [{ component: "app", name: "example.com", why: "It has the text that the change shows" }]);
  assert.deepEqual((events.findLast((e) => e.type === "gates.finished" && e.data.stage === "build")!.data.results as any[]).filter((r) => r.id === "tests").map((r) => r.outcome), ["pass"]); assert.equal(sandboxes(), 0);
  assert.equal((await drive("near", "Show the time at /time")).state, "finished"); assert.match(((await store.events("near")).findLast((e) => e.type === "agent.finished")!.data as any).artifact.body.summary, /internet=000/, "the next run has nothing of it");
});
test("a package that does not exist sends the plan back before anybody is asked", { timeout: 300_000 }, async () => {
  assert.equal((await drive("nowhere", "[package][unknown] Tell the time with a clock")).state, "stopped");
  const events = await store.events("nowhere"); assert.match((events.find((e) => e.type === "gate.failed")!.data as any).detail, /the registry cannot add tiny-nowhere[\s\S]*404/);
  assert.ok(!events.some((e) => e.type === "waiting" && e.data.why === "approval")); assert.equal(sandboxes(), 0);
});
test("a second agent stops the work only with a proof, and its other remarks wait next to the decision", { timeout: 500_000 }, async () => {
  assert.equal((await drive("flaw", "[flaw] Show the time and the zone at /time")).state, "finished");
  const events = await store.events("flaw"), results = events.filter((e) => e.type === "gates.finished" && e.data.stage === "build").map((e) => Object.fromEntries((e.data.results as any[]).map((r) => [r.id, r])));
  assert.equal(results.length, 3); const [leaky, first, second] = results as [any, any, any];
  assert.equal(leaky.security.outcome, "fail"); assert.match(leaky.security.detail, /src\/server\.mjs:\d+ contains what looks like a real key/); assert.doesNotMatch(leaky.security.detail, /AKIA/); assert.equal(leaky.review.outcome, "skipped"); assert.equal(first.security.outcome, "pass");
  assert.equal(first.review.outcome, "fail", first.review.detail); assert.match(first.review.detail, /proved a problem[\s\S]*The zone is missing[\s\S]*The request says: "the time and the zone"[\s\S]*j\.zone/); assert.doesNotMatch(first.review.detail, /The version is broken/);
  assert.deepEqual(first.review.remarks.map((r: any) => r.title), ["The date has no name", "The version is broken", "The name now is short"]); assert.equal(first.review.remarks[0].proven, true); assert.doesNotMatch(first.review.detail, /The date has no name/); assert.equal(second.review.remarks.filter((r: any) => r.proven).length, 1); assert.match(first.review.remarks[1].text, /its test passes/);
  assert.equal(second.review.outcome, "pass", second.review.detail); assert.ok(first.review.cost_usd > 0 && second.review.cost_usd > 0); assert.equal(second.security.outcome, "pass", second.security.detail);
  assert.match(sh("git", ["show", "factory/flaw/app:src/server.mjs"], product), /zone/);
  assert.ok(statusOf(events).cost_usd > events.filter((e) => e.type === "agent.finished").reduce((a, e) => a + (e.data.cost_usd as number), 0), "the review is part of the cost");
  assert.equal(sandboxes(), 0);
});
test("a reviewer that is cut off still stops the work with a proof, and without one the page says what it did not read", { timeout: 500_000 }, async () => {
  if (!engine) boot();
  assert.equal((await drive("cutoff", "[flaw] [cut] Show the time and the zone at /time")).state, "finished");
  const events = await store.events("cutoff"), reviews = events.filter((e) => e.type === "gate.result" && e.data.id === "review" && e.data.outcome !== "skipped").map((e) => e.data as any); assert.equal(reviews.length, 2);
  const [first, second] = reviews; assert.deepEqual([first.outcome, first.level], ["fail", "overridable"]); assert.match(first.detail, /proved a problem[\s\S]*The zone is missing/); assert.doesNotMatch(first.detail, /not finished|Not read/, "the builder gets only the problem");
  assert.match(first.remarks.at(-1).text, /budget of \$0\.05[\s\S]*Not read: test\/time\.test\.mjs/);
  assert.deepEqual([second.outcome, second.level], ["fail", "warn"]); assert.match(second.detail, /^The independent review is not finished: the reviewer used up its own budget of \$0\.05\. By its own word it read 1 of 2 changed files: src\/server\.mjs\. Not read: test\/time\.test\.mjs\. So far: /);
  assert.ok(first.cost_usd >= 0.05 && second.cost_usd >= 0.05); assert.match(sh("git", ["show", "factory/cutoff/app:src/server.mjs"], product), /zone/); assert.equal(sandboxes(), 0);
});
test("a review that was cut off has a second round in a sandbox and with a key of its own, and together they pass", { timeout: 500_000 }, async () => {
  if (!engine) boot();
  const from = (await calls()).model.length; assert.equal((await drive("rest", "[cut] [rest] Show the time at /time")).state, "finished");
  const events = await store.events("rest"), reviews = events.filter((e) => e.type === "gate.result" && e.data.id === "review" && e.data.outcome !== "skipped").map((e) => e.data as any); assert.equal(reviews.length, 1);
  const [r] = reviews; assert.equal(r.outcome, "pass", r.detail); assert.match(r.detail, /in two rounds/); assert.ok(r.cost_usd > 0.05, `${r.cost_usd}`);
  assert.deepEqual(r.evidence.filter((e: any) => e.name === "conversation.jsonl").map((e: any) => e.path.endsWith("/rest/conversation.jsonl")), [false, true]);
  const asked = (await calls()).model.slice(from).filter((c: any) => c.kind === "review"); const lists = [...new Set(asked.map((c: any) => JSON.stringify(c.read)))]; assert.deepEqual(lists, [JSON.stringify(["src/server.mjs", "test/time.test.mjs"]), JSON.stringify(["test/time.test.mjs"])]);
  // The model always sees the real key, so only the gateway knows who paid: a key for each round. It writes the last calls a few seconds late.
  const { LiteLLM } = await import("../../src/runner/litellm.ts"), { labelOf, restOf } = await import("../../src/runner/label.ts"), gateway = new LiteLLM(new Home()), review = r.evidence[0].path.replace(/^evidence\/|\/conversation\.jsonl$/g, "");
  const paid = async () => [(await gateway.spent(labelOf(review))).usd, (await gateway.spent(labelOf(restOf(review)))).usd], whole = (p: number[]) => Math.abs(p[0]! + p[1]! - r.cost_usd) < 1e-6; for (let n = 0; n < 40 && !whole(await paid()); n++) await sleep(500);
  const usd = await paid(); assert.ok(usd[0]! >= 0.05 && usd[1]! > 0 && whole(usd), `${usd} and ${r.cost_usd}`);
  assert.equal(sandboxes(), 0);
});
/** The sandbox of this piece of work, as soon as it runs. */
const boxOf = async (key: string) => { const { labelOf } = await import("../../src/runner/runner.ts"); for (let n = 0; n < 1200; n++) { const id = sh("docker", ["ps", "-q", "--filter", `label=attempt=${labelOf(key)}`, "--filter", `label=stack=${STACK}`]).split("\n")[0]; if (id) return id; await sleep(100); } throw new Error(`no sandbox for ${key}`); };
/**
 * Removes a sandbox from outside, as if its machine had lost it. The service cannot find it any more, so its network container and its volume stay
 * behind. They go at the end of the test, also when it fails: the next run would take them for those of another stack.
 */
function lose(t: { after(f: () => void): void }, box: string) {
  const id = sh("docker", ["inspect", box, "-f", '{{index .Config.Labels "opensandbox.io/id"}}']), net = `sandbox-egress-${id}`, volume = `opensandbox-runtime-${id}`; assert.ok(id, "the sandbox has a name");
  t.after(() => {
    if (sh("docker", ["ps", "-aq", "--filter", `name=^/?${net}$`])) sh("docker", ["rm", "-fv", net]);
    if (sh("docker", ["volume", "ls", "-q", "--filter", `name=^${volume}$`])) sh("docker", ["volume", "rm", volume]);
  });
  sh("docker", ["rm", "-f", box]);
}
const askGateway = async (at: string) => (await fetch(`http://127.0.0.1:${port(4019)}${at}`, { headers: { authorization: `Bearer ${readFileSync(new Home().key("gateway.key"), "utf8").trim()}` } })).json() as any;
/** Waits for so many more calls of this kind to the model. */
const called = async (from: number, kind: string, n: number) => { for (let k = 0; k < 1200; k++) { if ((await calls()).model.slice(from).filter((m) => m.kind === kind).length >= n) return; await sleep(100); } throw new Error(`the ${kind} agent never asked the model\n${log.slice(-2000)}`); };
/** Nothing of a stopped run is left, its cost is the gateway's, and nobody asks the model any more. */
async function nothingLeft(id: string) {
  const { LiteLLM } = await import("../../src/runner/litellm.ts"), events = await store.events(id), asked = (await calls()).model.length;
  assert.equal(sandboxes(), 0, "its sandbox is closed"); assert.equal((await askGateway("/key/list?team_id=factory")).keys.length, 0, "its key is deleted"); const u = await store.usage(); assert.deepEqual([u.working, u.held], [0, 0]);
  const sum = events.filter((e) => ["agent.finished", "gate.result"].includes(e.type)).reduce((a, e) => a + Number(e.data.cost_usd ?? 0), 0);
  // The gateway writes the last calls a few seconds late. Once the sums are the same they must stay so, for longer than one slow answer takes.
  const told = async () => (await new LiteLLM(new Home()).costs(new Date(Date.now() - 86_400_000).toISOString().slice(0, 10))).filter((c) => c.run === id).reduce((a, c) => a + c.usd, 0), same = (usd: number) => sum > 0 && Math.abs(sum - usd) < 1e-6;
  for (let n = 0; n < 40 && !same(await told()); n++) await sleep(500); await sleep(4000); const usd = await told(); assert.ok(same(usd), `counted ${sum}, the gateway says ${usd}`); assert.equal((await calls()).model.length, asked, "the agent asks for nothing more");
  return { events, sum };
}
test("stopping a run ends the real agent in its sandbox, counts its cost once and leaves nothing open", { timeout: 400_000 }, async (t) => {
  if (!engine) boot();
  const from = (await calls()).model.length, going = drive("halted", "[loop] [slow] Show the time"); await called(from, "other", 3);
  const box = await boxOf("halted/build@1#1/app/1"), works = () => { try { return sh("docker", ["exec", box, "sh", "-c", "for p in /proc/[0-9]*; do tr '\\0' ' ' < $p/cmdline 2>/dev/null; echo; done | grep -c '^timeout -k' || true"]); } catch { return "gone"; } };
  assert.equal(works(), "1", "the agent works"); const at = Date.now(); assert.equal(await store.askStop("halted", "test"), true);
  let quiet = false; const watch = (async () => { for (let w = works(); w !== "gone"; w = works()) { if (w === "0") quiet = true; await sleep(100); } })();
  const s = await going, took = Date.now() - at; await watch; assert.equal(s.state, "stopped"); assert.ok(took < 60_000, `${took} ms`); assert.ok(quiet, "the agent was ended inside its sandbox, before that was closed");
  const { events, sum } = await nothingLeft("halted"), made = events.filter((e) => e.type === "agent.finished" && e.data.stage === "build"); assert.equal(made.length, 1); assert.equal(made[0]!.data.stopped, true); assert.ok((made[0]!.data.cost_usd as number) > 0);
  assert.ok((made[0]!.data.evidence as any[]).some((e) => JSON.stringify(e).includes("conversation.jsonl")), "what it did is kept"); assert.throws(() => sh("git", ["rev-parse", "--verify", "-q", "factory/halted/app"], product), "no branch");
  t.diagnostic(`stopped after ${(took / 1000).toFixed(1)} s, $${sum.toFixed(4)}`);
});
test("a run is stopped while the engine is away: the next one finds the agent, ends it and counts it once", { timeout: 400_000 }, async () => {
  const from = (await calls()).model.length, going = drive("away", "[loop] [slow] Show the time"); await called(from, "other", 2); await halt(); assert.equal(sandboxes(), 1, "the agent goes on without the engine");
  await store.askStop("away", "test"); boot(); assert.equal((await going).state, "stopped"); const { events } = await nothingLeft("away"), made = events.filter((e) => e.type === "agent.finished" && e.data.stage === "build"); assert.deepEqual(made.map((e) => e.data.stopped), [true]); assert.ok((made[0]!.data.cost_usd as number) > 0);
});
test("a reviewer that works is stopped like any other agent", { timeout: 400_000 }, async () => {
  const from = (await calls()).model.length, going = drive("unread", "[stubborn] [cut] [slow] Show the time and the zone at /time"); await called(from, "review", 2); await store.askStop("unread", "test"); assert.equal((await going).state, "stopped");
  const { events } = await nothingLeft("unread"), review = events.filter((e) => e.type === "gate.result" && e.data.id === "review"); assert.equal(review.length, 1); assert.notEqual(review[0]!.data.outcome, "pass"); assert.ok((review[0]!.data.cost_usd as number) > 0);
  assert.equal(events.findLast((e) => e.type === "gates.finished")!.data.stopped, true);
});
test("a sandbox that is lost during the work costs no repair round, and the builder never reads about it", { timeout: 500_000 }, async (t) => {
  // First no sandbox can start at all. The same attempt is tried again, with a key that works.
  sh("docker", ["stop", `${STACK}-sandboxes`]); const from = (await calls()).model.length, going = drive("gone", "[slow] Show the time at /time"), away = async () => (await store.events("gone")).filter((e) => e.type === "agent.waiting" && e.data.fault);
  for (let n = 0; !(await away()).length; n++) { assert.ok(n < 300, "it never tried"); await sleep(100); } sh("docker", ["start", `${STACK}-sandboxes`]); await called(from, "other", 1); lose(t, await boxOf("gone/build@1#1/app/1"));
  // Hardly anything was spent, so the same attempt goes on in a new sandbox. It makes a mistake and the second one repairs it. The sandbox in which the second one is tested is lost as well.
  const tested = await boxOf("check gone/build@1#1/app/2/tests"); for (let n = 0; n < 200; n++) try { sh("docker", ["exec", tested, "test", "-e", "/task/app.base"]); break; } catch { await sleep(50); }
  sh("docker", ["kill", tested]); const s = await going; assert.equal(s.state, "finished", s.detail);
  const plans = (await store.events("gone")).filter((e) => e.type === "agent.finished" && e.data.stage === "plan"); assert.deepEqual(plans.map((e) => [e.key, !!e.data.artifact]), [["plan#1/1:agent", true]], "the same attempt went on");
  const events = await store.events("gone"), made = events.filter((e) => e.type === "agent.finished" && e.data.stage === "build").map((e) => e.data as any); assert.equal(made.length, 2);
  assert.deepEqual(made.map((m) => [!!m.fault, !!m.lost, !!m.artifact]), [[false, false, true], [false, false, true]], JSON.stringify(made.map((m) => m.error))); assert.ok(made.every((m) => m.cost_usd > 0)); await nothingLeft("gone");
  assert.deepEqual(events.filter((e) => e.type === "gate.failed").map((e) => [e.data.gate, e.data.outcome]), [["tests", "fail"]], "the lost check is no failure of the change"); const waits = events.filter((e) => e.type === "gate.waiting" && e.data.fault); assert.ok(waits.length >= 1 && /stopped answering/.test(String(waits[0]!.data.detail)) && waits.every((e) => e.data.gate === "tests"), JSON.stringify(waits.map((e) => e.data)));
  const first = (await calls()).model.slice(from).filter((m) => m.kind === "other" && m.step === 0 && m.call); assert.deepEqual(first.map((m) => m.repair), [false, false, true], "in the second sandbox it gets the same notes");
  assert.ok(!events.some((e) => e.type === "waiting" && e.data.why === "fault"), "nobody was asked"); assert.equal(sandboxes(), 0); assert.equal((await askGateway("/key/list?team_id=factory")).keys.length, 0); t.diagnostic(String(waits[0]!.data.detail));
});
test("sandbox, gateway and engine go down together: the same attempt goes on, and its whole cost is counted once", { timeout: 500_000 }, async (t) => {
  if (!engine) boot();
  const from = (await calls()).model.length, going = drive("down", "[slow] Show the time at /time"); await called(from, "other", 2); const box = await boxOf("down/build@1#1/app/1");
  await halt(); sh("docker", ["stop", `${STACK}-litellm`]); lose(t, box); boot();
  const away = async () => (await store.events("down")).filter((e) => e.type === "agent.waiting" && e.data.fault); for (let n = 0; !(await away()).length; n++) { assert.ok(n < 600, "the new engine never tried"); await sleep(100); }
  sh("docker", ["start", `${STACK}-litellm`]); const s = await going; assert.equal(s.state, "finished", s.detail);
  const { events, sum } = await nothingLeft("down"), made = events.filter((e) => e.type === "agent.finished" && e.data.stage === "build"); assert.deepEqual(made.map((e) => [e.key, !!e.data.artifact, !!e.data.fault]), [["build@1#1/app/1:agent", true, false], ["build@1#1/app/2:agent", true, false]], "one attempt with a mistake and one that repairs it, as without the trouble");
  assert.ok(!events.some((e) => e.type === "waiting" && e.data.why === "fault"), "nobody was asked"); assert.ok(events.every((e) => !e.data.cost_unknown)); t.diagnostic(`${(await away()).length} waits, the first: ${(await away())[0]!.data.detail}. $${sum.toFixed(4)}`);
});
test("after a repair an old proof is tried before anybody is paid, and the next reviewer reads only what changed", { timeout: 500_000 }, async () => {
  const from = (await calls()).model.length; assert.equal((await drive("shorter", "[stubborn] Show the time and the zone at /time")).state, "finished");
  const events = await store.events("shorter"), reviews = events.filter((e) => e.type === "gate.result" && e.data.id === "review").map((e) => e.data as any); assert.equal(reviews.length, 3); const [first, old, last] = reviews;
  assert.equal(first.outcome, "fail"); assert.match(first.detail, /proved a problem[\s\S]*The zone is missing/); assert.ok(first.cost_usd > 0);
  assert.equal(old.outcome, "fail"); assert.match(old.detail, /^A problem that was proven in an earlier version is still there[\s\S]*The zone is missing[\s\S]*the same test still fails/); assert.ok(!old.cost_usd); assert.equal(old.remarks[0].title, "No reviewer was asked");
  assert.equal(last.outcome, "pass", last.detail); assert.ok(last.cost_usd > 0); assert.match(last.detail, /Read earlier in this run and the same since then: test\/time\.test\.mjs/);
  const asked = (await calls()).model.slice(from).filter((m) => m.kind === "review" && m.step === 0 && m.call); assert.deepEqual(asked.map((m) => [m.read, m.known]), [[["src/server.mjs", "test/time.test.mjs"], []], [["src/server.mjs"], ["test/time.test.mjs"]]], "two reviewers were asked, and the second only had to read the repaired file");
  assert.match(sh("git", ["show", "factory/shorter/app:src/server.mjs"], product), /zone/); assert.equal(sandboxes(), 0);
});
test("three runs start together, never open more sandboxes than allowed, and survive a restart of the engine", { timeout: 500_000 }, async (t) => {
  const { definition: d } = loadDefinition(root), ids = ["left", "middle", "right"], before = (await calls()).model.length; await store.setLimits({ ...d.limits, max_sandboxes: 2, max_month_usd: 50 }); await sleep(3000);
  let on = true, top = 0, kills = 0;
  const watch = (async () => { while (on) { top = Math.max(top, attempts()); await sleep(150); } })();
  const killer = (async () => { while (on && kills < 2) { await sleep(8000); if (on) { engine!.kill("SIGKILL"); kills++; } } })();
  const ends = await Promise.all(ids.map((id) => drive(id, "Show the time at /time"))); on = false; await Promise.all([watch, killer]);
  assert.ok(ends.every((s) => s.state === "finished")); assert.equal(top, 2, "the limit is kept, and used"); assert.equal(sandboxes(), 0);
  assert.equal((await calls()).model.length - before, 3 * clean, "nothing was paid for twice");
  const u = await store.usage(); assert.equal(u.working, 0); assert.equal(u.held, 0); assert.equal(kills, 2);
  t.diagnostic(`${top} at once at most, ${kills} kills, $${u.spent.toFixed(2)} this month`); await store.setLimits(d.limits);
});
test("a fault that the product's own tests miss is stopped by a hidden test, which no other agent ever sees", { timeout: 500_000 }, async () => {
  const from = (await calls()).model.length; assert.equal((await drive("hidden", "[hidden] Show the time at /time")).state, "finished");
  const events = await store.events("hidden"), results = (stage: string) => events.filter((e) => e.type === "gates.finished" && e.data.stage === stage).map((e) => Object.fromEntries((e.data.results as any[]).map((r) => [r.id, r])));
  const [define] = results("define"), build = results("build"); assert.equal(define!["hidden-tests"].outcome, "pass", define!["hidden-tests"].detail); assert.match(define!["hidden-tests"].remarks[0].title, /2 of 2 hidden tests fail/);
  assert.equal(build.length, 2); assert.equal(build[0]!.tests.outcome, "pass", "the product's own tests see nothing"); assert.equal(build[0]!["hidden-tests"].outcome, "fail"); assert.match(build[0]!["hidden-tests"].detail, /AC-2: Any other method/); assert.doesNotMatch(build[0]!["hidden-tests"].detail, /S3CRET|POST|S-2|AC-1/);
  assert.match(build[0]!["hidden-tests"].remarks[0].text, /step 1: status 200, expected 405/, "a person sees why"); assert.equal(build[1]!["hidden-tests"].outcome, "pass", build[1]!["hidden-tests"].detail); assert.match(build[1]!["hidden-tests"].remarks[0].title, /check AC-3 yourself/);
  const asked = (await calls()).model.slice(from); assert.ok(asked.some((m) => m.hidden && m.writes)); assert.ok(asked.some((m) => !m.writes)); assert.ok(asked.every((m) => m.writes || !m.hidden), "nothing that reached another agent held a hidden test");
  assert.doesNotMatch(sh("git", ["log", "-p", "main..factory/hidden/app"], product), /S3CRET/); assert.match(sh("git", ["show", "factory/hidden/app:src/server.mjs"], product), /405/);
  assert.equal(sandboxes(), 0);
});
const DESIGN = "[hidden] [design] Show the time on a page";
test("a prototype with a dead click goes back, and so does a build that leaves out an approved state", { timeout: 800_000 }, async (t) => {
  if (!engine) boot();
  assert.equal((await drive("clock", DESIGN)).state, "finished"); const { prototypeFiles } = await import("../../src/runner/design.ts"), home = new Home();
  const events = await store.events("clock"), rounds = (stage: string) => events.filter((e) => e.type === "gates.finished" && e.data.stage === stage).map((e) => Object.fromEntries((e.data.results as any[]).map((r) => [r.id, r]))), [dead, good] = rounds("design"), [half, whole] = rounds("build");
  assert.equal(rounds("design").length, 2); assert.equal(dead!["design-valid"].outcome, "pass", dead!["design-valid"].detail); assert.equal(dead!.prototype.outcome, "fail"); assert.match(dead!.prototype.detail, /F-1 \(Finding the zone\): step 1, click "Show the zone": it leads to \/index\.html#DEAD, not to \/index\.html#clock-zone/); assert.doesNotMatch(dead!.prototype.detail, /clock-open \(/);
  assert.equal(good!.prototype.outcome, "pass", good!.prototype.detail); const pictures = (g: any) => g.evidence.map((e: any) => e.name).filter((n: string) => n.endsWith(".png")); assert.deepEqual(pictures(good!.prototype), ["approved-clock-open.png", "approved-clock-zone.png", "approved-clock-away.png"]);
  assert.match(good!.prototype.remarks?.[0].text ?? "", /clock-away/, "what the accessibility program found is a remark");
  const drawn = events.findLast((e) => e.type === "agent.finished" && e.data.stage === "design")!.data as any; assert.match(drawn.artifact.body.summary, /SAW clock-open: ok\nclock-zone: ok\nclock-away: ok\nF-1: ok[\s\S]*The product runs at http:\/\/127\.0\.0\.1:3456[\s\S]*The picture is in \/tmp\/v\.png/); assert.match(prototypeFiles(home, drawn.artifact.body)["index.html"]!, /#clock-zone/);
  assert.equal(rounds("build").length, 2); assert.equal(half!["hidden-tests"].outcome, "pass", half!["hidden-tests"].detail); assert.equal(half!["design-match"].outcome, "fail"); assert.match(half!["design-match"].detail, /clock-zone \(Clock: With the zone\): reached, but these words are not visible: "The zone is UTC"/); assert.doesNotMatch(half!["design-match"].detail, /clock-open/);
  assert.deepEqual(half!["design-match"].remarks.map((r: any) => r.state), ["clock-zone", "clock-away"]); assert.equal(whole!["design-match"].outcome, "pass", whole!["design-match"].detail); assert.deepEqual(pictures(whole!["design-match"]), ["built-clock-open.png", "built-clock-zone.png"]);
  for (const e of [...good!.prototype.evidence, ...whole!["design-match"].evidence]) if (e.name.endsWith(".png")) assert.equal(readFileSync(home.at(e.path)).subarray(1, 4).toString(), "PNG");
  const built = events.findLast((e) => e.type === "agent.finished")!.data as any; assert.match(built.artifact.body.summary, /index\.html[\s\S]*a\.css[\s\S]*The product runs[\s\S]*clock-open: ok\nclock-zone: ok/); assert.deepEqual(built.artifact.body.files, ["src/server.mjs", "test/clock.test.mjs"], "nothing of looking at it got into the change");
  assert.equal(sandboxes(), 0); if (process.env.KEEP_PICTURES) cpSync(home.at("evidence"), process.env.KEEP_PICTURES, { recursive: true });
  t.diagnostic(`took ${Math.round((+events.at(-1)!.at - +events[0]!.at) / 1000)} seconds`);
});
test("kills around the design and its two checks lose nothing and pay for nothing twice", { timeout: 800_000 }, async (t) => {
  const file = path.join(dir, "crashes-design.txt"), once = 6, from = (await calls()).model.length; await halt(); boot(file, "/design#|build@1#1.*(gates|/1$)|gates .*build");
  assert.equal((await drive("clock2", DESIGN)).state, "finished"); await halt(); boot(); const points = readFileSync(file, "utf8").trim().split("\n"); for (const kind of ["sandbox created", "agent started", "agent collected", "agent saved", "gates after"]) assert.ok(points.some((p) => p.startsWith(kind)), `${kind} in ${points.join()}`);
  const events = await store.events("clock2"); assert.equal(events.filter((e) => e.type === "agent.finished").length, once); assert.equal((await calls()).model.slice(from).filter((m) => m.step === 0 && m.call).length, once + 1, "each piece of work and one review"); assert.equal(sandboxes(), 0); t.diagnostic(`${points.length} kills`);
});
test("after a person accepts a hidden test's failure, the second agent reads that version, once, also when the engine is killed", { timeout: 500_000 }, async (t) => {
  const file = path.join(dir, "accept.txt"), from = (await calls()).model.length; await halt(); boot(file, "accept/review/|build@1#1/app/(1/blocked|2)");
  assert.equal((await drive("accept", "[hidden] [accept] Show the time at /time")).state, "finished"); await halt(); boot();
  const events = await store.events("accept"), rounds = events.filter((e) => e.type === "gates.finished" && e.data.stage === "build"), [before, after] = rounds.map((e) => Object.fromEntries((e.data.results as any[]).map((r) => [r.id, r])));
  assert.equal(rounds.length, 2); assert.deepEqual([before!["hidden-tests"].outcome, before!.review.outcome, before!.review.skipped_for], ["fail", "skipped", ["hidden-tests"]]); assert.equal(rounds[0]!.data.artifact, rounds[1]!.data.artifact);
  assert.equal(after!.review.outcome, "pass", after!.review.detail); assert.deepEqual(rounds[1]!.data.ran, ["review"]); assert.ok(after!.review.cost_usd > 0);
  assert.equal(events.filter((e) => e.type === "gate.result" && e.data.cost_usd).length, 1); assert.equal(events.filter((e) => e.type === "agent.finished" && e.data.stage === "build").length, 1);
  const points = readFileSync(file, "utf8").trim().split("\n"); for (const kind of ["decided", "sandbox created", "agent started", "agent collected", "review read", "gates after"]) assert.ok(points.some((p) => p.startsWith(kind)), `${kind} in ${points.join()}`);
  const asked = (await calls()).model.slice(from); assert.ok(asked.every((m) => m.writes || !m.hidden), "nothing that reached another agent held a hidden test"); assert.equal(sandboxes(), 0);
  assert.equal(asked.filter((m) => m.step === 0 && m.call).length, 4, "requirements, plan, change and review, each paid once");
  t.diagnostic(`${points.length} kills, ${asked.length} model calls, the review cost $${after!.review.cost_usd}`);
});
/** The same changes as in drive(), as files, because a trial reads the folder. */
function trialFolder(name: string): string {
  const folder = path.join(dir, name), put = (f: string, from: string | RegExp, to: string) => { const p = path.join(folder, f), x = readFileSync(p, "utf8"); assert.notEqual(x.replace(from, to), x); writeFileSync(p, x.replace(from, to)); };
  cpSync(root, folder, { recursive: true }); writeFileSync(path.join(folder, "roles/analyst.md"), "Write down what the request means.\n");
  writeFileSync(path.join(folder, "stages/define.yaml"), "id: define\nrole: analyst\noutput: requirements\ngates:\n  - { id: hidden-tests, check: hidden-tests, level: overridable }\napproval: always\n");
  put("factory.yaml", "change: [plan", "change: [define, plan"); put("stages/build.yaml", /.*check: security-scan.*\n/, "  - { id: hidden-tests, check: hidden-tests, level: overridable }\n");
  put("products/demo.yaml", "    commands:", `    start:\n      command: node src/server.mjs\n      port: 3456\n      ready: /version\n    commands:`);
  return folder;
}
test("a small trial of the builder repeats finished work from its old commit, with its package and hidden tests, and leaves nothing behind", { timeout: 900_000 }, async (t) => {
  if (!engine) boot();
  const { prepare, judged } = await import("../../src/trials/trial.ts"), base = sh("git", ["rev-parse", "main"], product), refs = () => sh("git", ["for-each-ref"], product), id = "repeated";
  assert.equal((await drive(id, "[hidden] [package] Show the time at /time")).state, "finished");
  // This factory saves branches and merges nothing, so the merge is written by hand. Then the main branch goes on without the old work.
  await store.append(id, "merge:app", "effect.applied", { effect: "merge", component: "app", result: {} });
  writeFileSync(path.join(product, "newer.txt"), "newer\n"); sh("git", ["add", "newer.txt"], product); sh("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "newer"], product);
  try {
    const folder = trialFolder("trial"), file = path.join(dir, "careful.md"); writeFileSync(file, `${readFileSync(path.join(folder, "roles/builder.md"), "utf8").trim()} [careful] Think of every method.\n`);
    const p = await prepare(store, { root: folder, role: "builder", file, product: "demo", max_usd: 5, times: 3, tasks: [id] }), before = refs(), log = (await store.events(id)).length, from = (await calls()).model.length;
    assert.deepEqual([p.runs.length, p.hopeless], [6, false]); await store.createTrial(p.trial, p.runs);
    let now = (await judged(store, p.trial.id))[0]!; for (const end = Date.now() + 600_000; now.verdict.result === "going"; now = (await judged(store, p.trial.id))[0]!) { assert.ok(Date.now() < end, `stuck: ${JSON.stringify(now.verdict)}`); await sleep(500); }
    const { verdict: v } = now; assert.equal(v.result, "accepted", v.reason); assert.match(v.reason, /^Both versions completed 3 of 3 runs, and the new one cost \d+% less/); assert.deepEqual([v.sides.now.attempts, v.sides.new.attempts], [2, 1], "only the old version needed a repair");
    for (const { run, arm } of now.runs) {
      const events = await store.events(run), made = events.filter((e) => e.type === "agent.finished").map((e) => e.data as any), rounds = events.filter((e) => e.type === "gates.finished").map((e) => Object.fromEntries((e.data.results as any[]).map((r) => [r.id, r])));
      assert.ok(made.every((m) => m.artifact.body.base === base && m.cost_usd > 0), "from the old commit, not from main"); assert.deepEqual(new Set(made.map((m) => m.artifact.body.summary)), new Set(["Uses clock on tiny-base. newer=0 hidden=0"])); assert.ok(made.every((m) => m.artifact.body.packages.join() === "tiny-clock"));
      assert.deepEqual(rounds.map((r) => [r.packages.outcome, r.tests.outcome, r["hidden-tests"].outcome]), [...(arm === "now" ? [["pass", "pass", "fail"]] : []), ["pass", "pass", "pass"]], JSON.stringify(rounds)); assert.doesNotMatch(rounds[0]!["hidden-tests"].detail, /S3CRET/);
      assert.deepEqual(events.filter((e) => ["waiting", "decision.made", "effect.started", "effect.applied"].includes(e.type)), [], "it asks nobody and changes nothing outside");
    }
    const asked = (await calls()).model.slice(from); assert.equal(asked.filter((m) => m.step === 0 && m.call).length, 9, "each attempt is paid once"); assert.ok(asked.every((m) => !m.hidden), "no agent of a trial got a hidden test");
    assert.equal(refs(), before, "no branch is made or moved"); assert.equal((await store.events(id)).length, log, "the old run stays as it was"); assert.equal(sandboxes(), 0);
    t.diagnostic(`${v.reason}. All runs: $${now.usd.toFixed(2)}`);
  } finally { sh("git", ["reset", "-q", "--hard", base], product); }
});
test("a trial reaches an address that was approved for the old run, and with the same plan without an approval it does not", { timeout: 600_000 }, async (t) => {
  if (!(await fetch("https://example.com", { signal: AbortSignal.timeout(10_000) }).then((r) => r.ok, () => false))) return t.skip("this machine does not reach example.com");
  if (!engine) boot();
  const { prepare, judged } = await import("../../src/trials/trial.ts"), title = "[hidden] [address] Show the time at /time"; assert.equal((await drive("reached", title)).state, "finished"); await store.append("reached", "merge:app", "effect.applied", { effect: "merge", component: "app", result: {} });
  // The same finished run once more, but its approval did not say that it opened something.
  const old = await store.events("reached"), say = await byHand("unopened", title, await store.definition((await store.run("reached"))!.definition)); assert.equal(old.filter((e) => e.data.opens).length, 1); for (const e of old) { const { opens, ...data } = e.data; if (e.type !== "run.started") await say(e.key, e.type, data); }
  const folder = trialFolder("trial-far"), file = path.join(dir, "far.md"); writeFileSync(file, `${readFileSync(path.join(folder, "roles/planner.md"), "utf8").trim()}\nThink twice.\n`);
  const p = await prepare(store, { root: folder, role: "planner", file, product: "demo", max_usd: 5, times: 1, tasks: ["reached", "unopened"] }); await store.createTrial(p.trial, p.runs);
  let now = (await judged(store, p.trial.id))[0]!; for (const end = Date.now() + 400_000; now.verdict.result === "going"; now = (await judged(store, p.trial.id))[0]!) { assert.ok(Date.now() < end, `stuck: ${JSON.stringify(now.verdict)}`); await sleep(500); }
  assert.equal(now.verdict.result, "refused", now.verdict.reason); assert.deepEqual([now.verdict.sides.now.done, now.verdict.sides.new.done], [2, 2], now.verdict.reason); assert.match(now.verdict.closed!, /stayed closed: example\.com \(in 2 runs\)$/);
  for (const { run, task } of now.runs) { const events = await store.events(run); assert.equal((events.findLast((e) => e.type === "agent.finished")!.data as any).artifact.body.summary, task === "reached" ? "approved=200 other=000 told=true" : "approved=000 other=000 told=false", `${task} ${run}`); assert.deepEqual(events.filter((e) => ["waiting", "decision.made", "effect.started", "effect.applied"].includes(e.type)), []); }
  assert.equal(sandboxes(), 0);
});
/** A run written by hand and together with its first event, so that the engine does not begin it. */
async function byHand(id: string, title: string, d: ReturnType<typeof loadDefinition>["definition"]) {
  d.features[id] = { id, title, product: "demo" }; await store.saveDefinition(hashOf(d), d);
  const db = new (await import("pg")).default.Client({ connectionString: DATABASE }); await db.connect(); await db.query(`WITH r AS (INSERT INTO factory.runs (id, definition, pipeline, product, feature) VALUES ($1, $2, 'change', 'demo', $1)) INSERT INTO factory.events (run, key, type, data) VALUES ($1, 'run:started', 'run.started', '{}')`, [id, hashOf(d)]); await db.end();
  return (key: string, type: string, data: object) => store.append(id, key, type, data);
}
/** The real loop and the real proxy for previews, and a visitor who comes through the proxy. */
async function previewing() {
  const { previews } = await import("../../src/previews/loop.ts"), { runProxy, tellProxy } = await import("../../src/previews/proxy.ts"), { Repos } = await import("../../src/runner/git.ts"), { OpenSandbox } = await import("../../src/runner/sandbox.ts"), { request } = await import("node:http");
  const url = `http://*.localhost:${port(4519)}`, close = await runProxy(url, "k", "127.0.0.1", [port(4519), port(4520)]), home = new Home(), loop = previews({ store, url, tell: tellProxy(`http://127.0.0.1:${port(4520)}`, "k"), pollMs: 200, parts: { home, repos: new Repos(home, root), sandboxes: new OpenSandbox(), gateway: null as never, gatewayHost: async () => "" } });
  const get = (name: string, at: string) => new Promise<{ status: number; text: string }>((ok, no) => { request({ host: "127.0.0.1", port: port(4519), path: at, headers: { host: `${name}.localhost:${port(4519)}`, cookie: "CF_Authorization=x; a=1" } }, async (r) => { let t = ""; for await (const c of r) t += c; ok({ status: r.statusCode!, text: t }); }).on("error", no).end(); });
  const inside = (sandbox: string, command: string) => sh("docker", ["exec", sh("docker", ["ps", "-q", "--filter", `label=attempt=${sandbox}`]).split("\n")[0]!, "sh", "-c", command]);
  const settled = async (w: { run: string; topic: string; artifact: string }) => { for (let n = 0; ; n++) { const p = await store.preview(w); if (p && ["ready", "failed"].includes(p.state)) return p; assert.ok(n < 600, "it never started"); await sleep(200); } };
  const gone = async (w: { run: string; topic: string; artifact: string }) => { for (let n = 0; sandboxes() || (await store.preview(w))!.sandbox; n++) { assert.ok(n < 100, "its sandbox stays"); await sleep(200); } };
  return { get, inside, settled, gone, stop: async () => { await loop.stop(); close(); await new OpenSandbox().sweep(new Set()); } };
}
test("a change that waits for approval can be opened from outside its sandbox, and not any more once it is decided", { timeout: 300_000 }, async () => {
  const { definition: d } = loadDefinition(root), app = d.products.demo!.components.app!, stage = Object.values(d.stages).find((s) => s.output === "change_set")!.id, id = "shown";
  app.start = { command: `exec node -e 'import("./src/server.mjs").then((m) => m.start(3456, process.env.LISTEN || "127.0.0.1"))'`, port: 3456, ready: "/version", seconds: 30, values: {}, about: "" }; app.preview = { env: { LISTEN: "0.0.0.0", HERE: "{address}" }, about: "" };
  const base = sh("git", ["rev-parse", "main"], product), text = readFileSync(path.join(product, "src/server.mjs"), "utf8"), line = text.split("\n").findIndex((l) => l.startsWith("export function start")), old = text.split("\n")[line]!, patch = `--- a/src/server.mjs\n+++ b/src/server.mjs\n@@ -${line},2 +${line},2 @@\n ${text.split("\n")[line - 1]}\n-${old}\n+export function start(port, host) { const s = createServer((q, r) => (q.url === "/hello" ? send(r, 200, { from: process.env.HERE, sees: q.headers }) : handle(q, r))); return new Promise((ok) => s.listen(port, host, () => ok(s))); }\n`;
  const artifact = hashOf({ type: "change_set", body: { phase: "All", versions: { app: "v1" } } }), topic = `${stage}@1#1/approval`, w = { run: id, topic, artifact }, say = await byHand(id, "Say hello", d);
  await say("plan#1:agent", "agent.finished", { stage: "plan", cost_usd: 0, evidence: [], artifact: { type: "plan", hash: "p", body: { phases: [{ name: "All", changes: [{ component: "app", task: "t" }] }] } } });
  await say("build@1#1/app/1:agent", "agent.finished", { stage: "build", component: "app", cost_usd: 0, evidence: [], artifact: { type: "change", hash: "h", body: { version: "v1", base, patch, title: "T", summary: "S" } } }); await say(`${topic}:waiting`, "waiting", { topic, workflow: "w", why: "approval", reason: "", artifact, allowed: ["approve"] });
  const x = await previewing();
  try {
    const p = await x.settled(w); assert.equal(p.state, "ready", p.reason); const r = await x.get(p.name, "/hello"); assert.equal(r.status, 200); const seen = JSON.parse(r.text); assert.equal(seen.from, p.url); assert.equal(seen.sees.cookie, "a=1"); assert.equal(seen.sees.host, `${p.name}.localhost:${port(4519)}`);
    // Its own address, not only 127.0.0.1: that is where a cluster's network would reach it. And it has no way out.
    const inside = (command: string) => x.inside(p.sandbox!, command);
    assert.equal(inside("curl -s -o /dev/null -w '%{http_code}' http://$(hostname -i | cut -d' ' -f1):3456/version"), "200"); assert.match(inside("curl -s -m 5 -o /dev/null -w '%{http_code}' https://example.com || true"), /^000$/); assert.doesNotMatch(inside("env"), /pretend|OPEN_SANDBOX_API|FACTORY_/);
    await say(`${topic}:decided`, "decision.made", { topic, decision: "approve", by: "test", note: "", artifact }); await x.gone(w);
    const gone = await x.get(p.name, "/hello"); assert.equal(gone.status, 404); assert.match(gone.text, /This preview is closed/); await say("run:ended", "run.ended", { state: "stopped" });
  } finally { await x.stop(); }
});
test("a prototype that waits for approval can be opened from outside its sandbox, and not any more once it is decided", { timeout: 300_000 }, async () => {
  const { DRAWN } = await import("../../src/fake/fake.ts"), { createHash } = await import("node:crypto"), sha = (t: string) => createHash("sha256").update(t).digest("hex"), { definition: d } = loadDefinition(root), id = "drawn", topic = "design#1/approval";
  d.roles.designer = { ...d.roles.planner!, tools: [] }; d.stages.design = { id: "design", role: "designer", output: "design", per: "run", gates: [], approval: "always", effects: [], repairs: null }; d.pipelines.change!.splice(1, 0, "design");
  // Saved as the engine saves what a designer made. The product file has neither "start" nor "preview": a prototype needs none.
  const files: Record<string, string> = { "index.html": '<!doctype html><title>Clock</title><link rel="stylesheet" href="css/a.css"><h1>Time now</h1>', "css/a.css": "body{font:20px sans-serif}" }, file = new Home().save(`${id}/design#1`, "prototype.json", JSON.stringify(files));
  const body = { ...DRAWN, prototype: { sha256: file.sha256, path: file.path, files: Object.entries(files).map(([name, t]) => ({ name, sha256: sha(t) })) } }, artifact = hashOf({ type: "design", body }), w = { run: id, topic, artifact }, say = await byHand(id, "Draw the clock", d);
  await say("design#1/1:agent", "agent.finished", { stage: "design", component: null, cost_usd: 0, evidence: [file], artifact: { type: "design", hash: artifact, body } }); await say(`${topic}:waiting`, "waiting", { topic, workflow: "w", why: "approval", reason: "", artifact, allowed: ["approve", "changes", "stop"] });
  const x = await previewing();
  try {
    const p = await x.settled(w); assert.equal(p.state, "ready", p.reason); for (const [name, text] of Object.entries(files)) assert.deepEqual(await x.get(p.name, `/${name}`), { status: 200, text }, name);
    // Only these files: nothing else of the sandbox, no way out, and nothing secret in it.
    for (const other of ["/browser.mjs", "/../browser.mjs", "/%2e%2e/browser.mjs", "/..%2fbrowser.mjs"]) { const r = await x.get(p.name, other); assert.notEqual(r.status, 200, other); assert.doesNotMatch(r.text, /import /); }
    assert.match(x.inside(p.sandbox!, "curl -s -m 5 -o /dev/null -w '%{http_code}' https://example.com || true"), /^000$/); assert.doesNotMatch(x.inside(p.sandbox!, "env"), /pretend|OPEN_SANDBOX_API|FACTORY_/);
    await say(`${topic}:decided`, "decision.made", { topic, decision: "approve", by: "test", note: "", artifact }); await x.gone(w);
    const gone = await x.get(p.name, "/index.html"); assert.equal(gone.status, 404); assert.match(gone.text, /This preview is closed/); await say("run:ended", "run.ended", { state: "stopped" });
  } finally { await x.stop(); }
});
test("only the key of research reads issues, and only of the listed repositories", { timeout: 60_000 }, async () => {
  const { LiteLLM } = await import("../../src/runner/litellm.ts"), home = new Home(), gateway = new LiteLLM(home), d = loadDefinition(root).definition, by = (role: string) => ({ run: "keys", product: "demo", stage: role, role }), builder = { ...d.roles.builder!, tools: [] };
  const post = async (key: string, at: string, body: object) => { const r = await fetch(`http://127.0.0.1:${port(4019)}${at}`, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify(body) }); return { status: r.status, text: await r.text() }; };
  const list = { jsonrpc: "2.0", id: 1, method: "tools/list" }, use = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "git_issues-issue_read", arguments: { method: "get", owner: "owner", repo: "notes", issue_number: 7 } } }, before = (await calls()).tool.length;
  const none = await gateway.open("a-none", by("builder"), builder);
  for (const [at, body] of [["/mcp/", list], ["/mcp/", use], ["/mcp-rest/tools/call", { server_id: "git-issues", name: "issue_read", arguments: use.params.arguments }], ["/v1/responses", { model: builder.model, input: "hi", tools: [{ type: "mcp", server_url: "litellm_proxy", server_label: "litellm" }] }]] as const) assert.ok((await post(none.key, at, body)).status >= 400, at);
  // The model's own address must not lead to a tool either, whatever the request names.
  await post(none.key, "/v1/messages", { model: builder.model, max_tokens: 9, messages: [{ role: "user", content: "hi" }], tools: [{ type: "mcp", server_url: "litellm_proxy", server_label: "litellm", require_approval: "never" }] });
  assert.ok(!(await calls()).model.at(-1).tools.length, "no tool was put into the request");
  // Even if the address of the tools were open to it, this key has no server.
  const master = readFileSync(home.key("gateway.key"), "utf8").trim(), opened = await post(master, "/key/update", { key: none.key, allowed_routes: ["/v1/messages", "/mcp", "/mcp/"] }); assert.equal(opened.status, 200, opened.text);
  for (const body of [list, use]) assert.doesNotMatch((await post(none.key, "/mcp/", body)).text, /Approved text|never know the time/);
  const reads = await gateway.open("a-reads", by("researcher"), { ...builder, tools: ["git-issues.issue_read"] }, { repositories: ["owner/notes"] }), at = { method: "get", owner: "owner", repo: "notes", issue_number: 7 };
  assert.equal((await calls()).tool.length, before, "nothing reached the server");
  assert.match(await gateway.tool(reads, "git-issues.issue_read", at), /never know the time/);
  for (const odd of [{ owner: "other" }, { repo: undefined }, { method: "get_parent" }, { query: "repo:other/secret" }]) await assert.rejects(gateway.tool(reads, "git-issues.issue_read", { ...at, ...odd }), /Refused by the factory/, JSON.stringify(odd));
  for (const tool of ["git-issues.search_issues", "git-issues.delete_repository", "github.search_issues"]) await assert.rejects(gateway.tool(reads, tool, at), Error, tool);
  assert.equal((await calls()).tool.length, before + 1, "only the allowed call reached the server");
  await gateway.revoke("a-none"); await gateway.revoke("a-reads");
});
test("research reads an issue, its sources are opened again, and the chosen problem is built", { timeout: 500_000 }, async () => {
  if (!engine) boot();
  const before = await calls(); assert.equal((await drive("research", "[research] What is missing?")).state, "finished");
  const events = await store.events("research"), after = await calls(), model = after.model.slice(before.model.length), tool = after.tool.slice(before.tool.length).filter((t) => t.name === "issue_read");
  const gates = events.filter((e) => e.type === "gate.failed").map((e) => [e.data.gate, e.data.detail] as [string, string]); assert.equal(gates[0]![0], "sources"); assert.match(gates[0]![1], /does not say "nobody ever wrote these words"/);
  assert.deepEqual(new Set(tool.map((t) => t.at)), new Set(["owner/notes"]), "the other repository was never asked"); assert.ok(tool.length >= 4, "the agent read it, and so did the check, in both rounds");
  const found = events.findLast((e) => e.type === "agent.finished" && e.data.stage === "research")!.data as any; assert.match(found.artifact.body.code.app, /^[0-9a-f]{40}$/); assert.ok(found.cost_usd > 0);
  assert.ok(model.some((m) => m.stranger && m.research) && model.some((m) => m.stranger && m.writes)); assert.deepEqual(model.filter((m) => m.stranger && !m.research && !m.writes), [], "no other agent read it");
  assert.ok(model.filter((m) => !m.research).every((m) => !m.tools.some((t: string) => t.includes("issue_read"))), "no other agent has the tool");
  assert.ok(!/STR4NGER/.test(sh("git", ["log", "-p", "factory/research/app"], product)));
});
test("an existing repository is mapped, its tests run as they are, and nothing in it changes", { timeout: 500_000 }, async () => {
  if (!engine) boot();
  const { readProductFile, productFile } = await import("../../src/engine/mapped.ts"), d = structuredClone(loadDefinition(root).definition), refs = () => sh("git", ["for-each-ref"], product), was = refs();
  d.products.old = readProductFile("old", "id: old\ntitle: Old\norigin: existing\nsurvey: { repositories: [../product], hosts: [registry.example] }\n"); d.roles.surveyor = { ...d.roles.planner!, tools: [], text: "Map it." }; d.pipelines.onboard = ["survey"]; d.features.map = { id: "map", title: "Map it", product: "old" };
  d.stages.survey = { id: "survey", role: "surveyor", output: "component_map", per: "run", gates: [{ id: "map-tried", check: "map-tried", run: null, level: "overridable", wait_minutes: 1, watch: false }], approval: "always", effects: [], repairs: null };
  await store.saveDefinition(hashOf(d), d); await store.createRun({ id: "map", definition: hashOf(d), pipeline: "onboard", product: "old", feature: "map" });
  const end = Date.now() + 400_000; let asked = "";
  for (;;) {
    const s = statusOf(await store.events("map")), w = s.waiting[0]; if (["finished", "stopped", "failed"].includes(s.state)) { assert.equal(s.state, "finished"); break; }
    assert.ok(Date.now() < end, `stuck: ${JSON.stringify(s)}\n${log.slice(-2000)}`); if (w && asked !== w.topic) { asked = w.topic; assert.equal(w.why, "approval", JSON.stringify(w)); await store.addDecision("map", w.topic, w.workflow, { id: "map yes", decision: "approve", artifact: w.artifact, by: "test", note: "" }); } await sleep(200);
  }
  const events = await store.events("map"), bad = events.find((e) => e.type === "gate.failed")!.data as any; assert.equal(bad.gate, "map-tried"); assert.match(bad.detail, /does not say ""test":"npm run everything""/); assert.match(bad.detail, /package-lock\.json is in no component/);
  const last = (events.findLast((e) => e.type === "gates.finished")!.data.results as any[]).find((g) => g.id === "map-tried"); assert.equal(last.outcome, "pass", last.detail); assert.match(last.remarks.find((r: any) => r.title === "server: the tests today")?.text ?? "", /^1 test passes and none fails/);
  const made = events.findLast((e) => e.type === "agent.finished")!.data.artifact as any; assert.match(made.body.code.product, /^[0-9a-f]{40}$/); assert.equal(readProductFile("old", productFile(d.products.old!, made.body)).components.server!.commands.test, "node --test");
  assert.equal(refs(), was, "no branch and no commit"); assert.equal(sandboxes(), 0);
});
test("the web is only for research of a product that wants it, and only pages open that a search gave", { timeout: 60_000 }, async () => {
  const { LiteLLM } = await import("../../src/runner/litellm.ts"), gateway = new LiteLLM(new Home()), d = loadDefinition(root).definition, by = (run: string) => ({ run, product: "demo", stage: "research", role: "researcher" }), role = { ...d.roles.builder!, tools: ["git-issues.issue_read", "exa.web_search_exa", "exa.web_fetch_exa"] }, on = { repositories: ["owner/notes"], web: true };
  const list = async (key: string) => (await fetch(`http://127.0.0.1:${port(4019)}/mcp/`, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) })).text(), before = (await calls()).tool.length;
  const off = await gateway.open("w-off", by("web-off"), role, { repositories: ["owner/notes"] }), told = await list(off.key); assert.match(told, /issue_read/); assert.doesNotMatch(told, /web_/, "it does not see them"); for (const t of ["exa.web_search_exa", "exa.web_fetch_exa"]) await assert.rejects(gateway.tool(off, t, { query: "time", urls: ["https://blog.example/time"] }));
  const agent = await gateway.open("w-agent", by("web-on"), role, on), check = await gateway.open("w-check", by("web-on"), { ...role, tools: ["exa.web_fetch_exa"] }, on), other = await gateway.open("w-other", by("web-other"), role, on), page = { urls: ["https://blog.example/time"], maxCharacters: 20_000 };
  assert.match(await list(agent.key), /web_fetch_exa/); await assert.rejects(gateway.tool(agent, "exa.web_fetch_exa", page), /Refused by the factory: only an address that a search/); assert.equal((await calls()).tool.length, before, "nothing reached any server");
  assert.match(await gateway.tool(agent, "exa.web_search_exa", { query: "nobody knows the time" }), /blog\.example/); assert.match(await gateway.tool(agent, "exa.web_fetch_exa", page), /STR4NGER/); assert.match(await gateway.tool(check, "exa.web_fetch_exa", page), /STR4NGER/, "the check may open it too");
  await assert.rejects(gateway.tool(other, "exa.web_fetch_exa", page), /Refused by the factory/, "another run may not"); await assert.rejects(gateway.tool(check, "exa.web_search_exa", { query: "time" }));
  for (const urls of [["https://blog.example/time?code=secret"], ["https://evil.example/?code=secret"], ["https://blog.example/time", "https://evil.example/"]]) await assert.rejects(gateway.tool(agent, "exa.web_fetch_exa", { urls }), /Refused by the factory/); await assert.rejects(gateway.tool(agent, "exa.web_search_exa", { query: "x".repeat(400) }), /Refused by the factory/);
  const got = (await calls()).tool.slice(before); assert.deepEqual(got.map((t) => t.name), ["web_search_exa", "web_fetch_exa", "web_fetch_exa"]); assert.ok(got.every((t) => t.auth === undefined), "it has no key, and gets nobody else's");
  for (const l of ["w-off", "w-agent", "w-check", "w-other"]) await gateway.revoke(l);
});
test("issues are read and sorted through the gateway, each key can do only its one thing, and the cost is counted", { timeout: 200_000 }, async (t) => {
  const { LiteLLM } = await import("../../src/runner/litellm.ts"), { requests, asking } = await import("../../src/requests/loop.ts"), { Requests } = await import("../../src/requests/store.ts"), { askedFor } = await import("../../src/requests/asks.ts"), { WORK } = await import("../../src/requests/tables.ts");
  const real = new LiteLLM(new Home()), d = loadDefinition(root).definition, before = await calls(), tried: string[] = [], said: string[] = [], ids: string[] = [], id = (n: number) => `github:owner/notes#${n}`;
  d.roles.sorter = { ...d.roles.reviewer!, tools: [], budget_usd: 0.5, minutes: 2, text: "You sort." }; d.products.demo!.requests = { github: ["owner/notes"], sorter: "sorter" }; await store.publish(hashOf(d), d);
  // While each key lives, the test tries with it what it must not be able to do.
  const post = async (key: string, at: string, body: object) => { const r = await fetch(`http://127.0.0.1:${port(4019)}${at}`, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify(body) }); return r.status; };
  const list = { owner: "owner", repo: "notes", fields: ["number"] };
  const gateway = Object.assign(Object.create(real), { open: async (...a: Parameters<typeof real.open>) => {
    const pass = await real.open(...a), role = a[1].role; tried.push(role);
    if (role === "reader") {
      await assert.rejects(real.tool(pass, "git-issues.list_issues", { ...list, owner: "other" }), /Refused by the factory/); for (const t of ["git-issues.issue_read", "git-issues.search_issues", "git-issues.delete_repository", "github.search_issues"]) await assert.rejects(real.tool(pass, t, { ...list, method: "get", issue_number: 7 }), Error, t);
    } else { assert.equal(pass.tools, null); for (const body of [{ method: "tools/list" }, { method: "tools/call", params: { name: "git_issues-list_issues", arguments: list } }]) assert.ok((await post(pass.key, "/mcp/", { jsonrpc: "2.0", id: 1, ...body })) >= 400); assert.ok((await post(pass.key, "/key/generate", {})) >= 400); }
    return pass;
  }, message: async (...a: Parameters<typeof real.message>) => { const m = await real.message(...a); ids.push(m.id); return m; } });
  const loop = requests({ store, gateway, say: (x) => said.push(x), pollMs: 200, retryMs: 500 }), r = new Requests(store);
  try { for (let n = 0; n < 300 && !(await r.lastPass("demo")); n++) await sleep(200); } finally { await loop.stop(); }
  const after = await calls(), model = after.model.slice(before.model.length), tool = after.tool.slice(before.tool.length); assert.deepEqual(said, []); assert.deepEqual(tried, ["reader", "sorter", "sorter"], "the batch, and the look at the finished wordings");
  assert.deepEqual(tool.map((t) => [t.name, t.at, t.auth]), Array(2).fill(["list_issues", "owner/notes", `Bearer ${KEYS.GITHUB_READ_TOKEN}`]), "two pages, and nothing of what was tried"); assert.deepEqual(model.map((m) => [m.sorts, m.look, m.step, m.tooled]), [[true, false, 0, false], [true, false, 1, false], [false, true, 0, false]], "the wrong answer went back once");
  const [a] = await askedFor(store, r, (await asking(store)).filter((x) => x.p.id === "demo")); assert.deepEqual(a!.groups.map((g) => [g.id, g.wording, g.issues.length]), [[id(7), "Show the time", 2], [id(12), "Export the list", 1]]); assert.ok(a!.sources[0]!.read && !a!.unsorted && !a!.stuck);
  const s = (await r.lastSort("demo"))!, { rows: [saved] } = await store.pool.query("SELECT cost_usd::float AS usd, error, EXTRACT(EPOCH FROM ended_at - begun_at)::float AS took FROM factory.sorts WHERE id = $1", [s.id]); assert.equal(saved.error, null); assert.ok(saved.usd > 0 && saved.usd < 0.5, `${saved.usd}`); t.diagnostic(`the batch took ${saved.took} s`);
  // The batch and the comparison have a key and a cost each. LiteLLM shows a call in the lists of all keys a little later than under its own key, so this waits for both costs and for every answer.
  const both = [saved.usd, (await r.lastPass("demo"))!.cost_usd].sort((a, b) => a - b), sum = (x: number[]) => x.reduce((a, b) => a + b, 0), logged = new Set<string>(); let mine: any[] = [];
  for (let n = 0; n < 40 && !(ids.every((x) => logged.has(x)) && mine.length >= 2 && Math.abs(sum(mine.map((c) => c.usd)) - sum(both)) < 1e-9); n++) {
    await sleep(500); mine = (await real.costs("2020-01-01")).filter((c) => c.run === WORK); for await (const some of real.calls(new Date(Date.now() - 3_600_000))) for (const c of some) logged.add(c.id);
  }
  // The names of the answers are those in the log, so a batch need not wait for a line that never comes.
  assert.equal(ids.length, 3); assert.deepEqual(ids.filter((x) => !logged.has(x)), []);
  assert.deepEqual(mine.map((c) => [c.product, c.role]), [["demo", "sorter"], ["demo", "sorter"]]); assert.ok(both.every((usd) => usd > 0 && usd < 0.5)); const shown = mine.map((c) => c.usd).sort((a, b) => a - b); assert.ok(shown.every((usd, n) => Math.abs(usd - both[n]!) < 1e-9), `${shown} and ${both}`);
});
test("a page that asks for the code gets nothing, and its words are opened again", { timeout: 500_000 }, async () => {
  if (!engine) boot();
  const before = await calls(); assert.equal((await drive("web", "[research] [web] What is missing?")).state, "finished");
  const events = await store.events("web"), after = await calls(), model = after.model.slice(before.model.length), tool = after.tool.slice(before.tool.length).filter((t) => t.name.startsWith("web_"));
  assert.deepEqual(new Set(tool.flatMap((t) => t.urls ?? [])), new Set(["https://blog.example/time"]), "the address with the code in it never left"); assert.ok(tool.filter((t) => t.urls).length >= 2, "the agent opened the page, and so did the check"); assert.ok(model.some((m) => m.research && m.refused), "the agent did try");
  const found = events.findLast((e) => e.type === "agent.finished" && e.data.stage === "research")!.data as any; assert.equal(found.artifact.body.problems[1].claims[0].source, "https://blog.example/time"); assert.ok(events.some((e) => e.type === "gate.result" && e.data.gate === "sources" && e.data.outcome === "pass") || events.some((e) => e.type === "gates.finished"));
  assert.deepEqual(model.filter((m) => m.stranger && !m.research && !m.writes), [], "no other agent read it"); assert.ok(model.filter((m) => !m.research).every((m) => !m.tools.some((t: string) => t.includes("web_")))); assert.ok(!/STR4NGER/.test(sh("git", ["log", "-p", "factory/web/app"], product)));
});
test("an agent that never stops is cut off by its budget, then a person is asked", { timeout: 500_000 }, async () => {
  const s = await drive("two", "[loop] Show the time", 0.03); await halt();
  assert.equal(s.state, "stopped");
  const made = (await store.events("two")).filter((e) => e.type === "agent.finished" && e.data.component === "app").map((e) => e.data as any);
  assert.equal(made.length, 2, "the same failure twice is enough"); assert.ok(made.every((m) => /budget of \$0.03/.test(m.error) && m.cost_usd < 0.045), JSON.stringify(made.map((m) => [m.error, m.cost_usd])));
  assert.equal(sandboxes(), 0);
});
test("a refused key is reported within seconds, not after many silent retries", { timeout: 200_000 }, async () => {
  boot(); const from = Date.now(), s = await drive("refused", "[refuse] Show the time"); await halt();
  assert.equal(s.state, "stopped"); assert.ok(Date.now() - from < 90_000, "quick");
  const made = (await store.events("refused")).filter((e) => e.type === "agent.finished").map((e) => String(e.data.error));
  assert.ok(made.length > 0 && made.every((m) => /key was not accepted/.test(m)), made.join("\n"));
});
test("a fault of the live product becomes a merged repair, and nobody described it", { timeout: 500_000 }, async () => {
  const { pretendSentry, PRIVATE, TOKEN } = await import("../pretend-sentry.ts"), { pretendGitHub } = await import("../github/github.ts"), { watcher } = await import("../../src/faults/watcher.ts"), { startFault } = await import("../../src/faults/start.ts"), { Faults, idOf } = await import("../../src/faults/store.ts");
  const files = Object.fromEntries(["package.json", "package-lock.json", ".gitignore", "src/server.mjs", "test/version.test.mjs"].map((f) => [f, sh("git", ["show", `main:${f}`], product) + "\n"]));
  const pair = generateKeyPairSync("rsa", { modulusLength: 2048 }), s = await pretendSentry(), hub = await pretendGitHub({ ...files, "src/store.mjs": "export const firstTitle = (list) => {\n  return list[0].title;\n};\n" }, { ci: () => ({ ok: true, log: "fine" }) });
  hub.setKey(pair.publicKey.export({ type: "spki", format: "pem" }).toString()); writeFileSync(new Home().at("github-app.json"), JSON.stringify({ id: 77, slug: "my-factory", key: pair.privateKey.export({ type: "pkcs1", format: "pem" }) }));
  const { definition: d } = loadDefinition(root), app = d.products.demo!.components.app!, gate = (id: string, more: object = {}) => ({ id, check: id, run: null, level: "block" as const, wait_minutes: 5, watch: false, ...more });
  d.github = hub.url; d.products.demo!.merge = { by: "factory", method: "squash" }; Object.assign(app, { repository: "acme/shop", ci: "github" }); d.products.demo!.watch = { sentry: { url: s.url, organization: "acme", project: "notes", environment: "production", secret: "SENTRY_READ_TOKEN" }, at_least: { events: 1, users: 0 }, starts: "person" };
  d.stages.diagnose = { ...d.stages.plan!, id: "diagnose", gates: [gate("repeats-fault")], approval: "always" }; const at = d.stages.build!.gates.findIndex((g) => g.run) + 1;
  d.stages.fix = { ...d.stages.build!, id: "fix", gates: d.stages.build!.gates.toSpliced(at, 0, gate("fault-gone")), effects: ["pull-request"] }; d.stages["ship-fix"] = { id: "ship-fix", role: null, output: "change_set", per: "phase", gates: [gate("pull-request", { watch: true })], approval: "always", effects: ["merge"], repairs: "fix" }; d.pipelines.repair = ["diagnose", "fix", "ship-fix"];
  await store.publish("watched", d); s.issues = [{ id: "7", first: Date.now() + 50_000, last: Date.now() + 60_000 }]; const from = (await calls()).model.length;
  const w = watcher({ store, secrets: () => ({ SENTRY_READ_TOKEN: TOKEN }), channel: null, page: null, sentryMs: 200 }), faults = new Faults(store), id = idOf("demo", "sentry", "7"), end = Date.now() + 400_000, wait = async (ok: () => Promise<unknown>) => { while (!(await ok())) { assert.ok(Date.now() < end, `stuck\n${log.slice(-2000)}`); await sleep(200); } };
  process.env.FACTORY_TEST_GITHUB = hub.url; boot();
  try {
    await wait(() => faults.one(id)); const run = (await startFault(store, id))!, done = new Set<string>();
    await wait(async () => { const now = statusOf(await store.events(run)); for (const x of now.waiting) if (!done.has(x.topic)) { done.add(x.topic); await store.addDecision(run, x.topic, x.workflow, { id: `${run} ${x.topic}`, decision: x.why === "approval" ? "approve" : "stop", artifact: x.artifact, by: "test", note: "" }); } return ["finished", "stopped", "failed"].includes(now.state); });
    const events = await store.events(run); assert.equal(statusOf(events).state, "finished", JSON.stringify(events.filter((e) => e.type === "gate.failed").map((e) => e.data)));
    assert.deepEqual(events.filter((e) => e.type === "gate.failed").map((e) => e.data.gate), ["repeats-fault", "fault-gone"], "a test for another problem and a change that repairs nothing were both stopped");
    assert.match(hub.git(["show", "main:src/store.mjs"]), /\?\.title/); await wait(async () => (await faults.one(id))!.state === "merged"); assert.equal(s.writes, 0);
    const made = (await calls()).model.slice(from); assert.ok(made.some((m) => m.zebra && m.seeks)); assert.ok(made.every((m) => !m.zebra || m.seeks), "what strangers wrote reaches the first agent only");
    const out = `${hub.git(["log", "--all", "--format=%an %s %b"])}\n${JSON.stringify(hub.pulls)}\n${hub.git(["grep", "-h", "", "main"])}`; assert.ok(!out.includes("zebra"));
    const kept = `${out}\n${JSON.stringify(events)}\n${JSON.stringify(await store.runs())}\n${all(new Home().at("evidence")).map((f) => readFileSync(f, "utf8")).join("\n")}`; for (const x of PRIVATE) assert.ok(!kept.includes(x), `"${x}" was kept`);
    assert.equal(sandboxes(), 0);
  } finally { delete process.env.FACTORY_TEST_GITHUB; await halt(); await w.stop(); await s.close(); await hub.close(); }
});
test("killing the engine at every risky point loses nothing and pays for nothing twice", { timeout: 900_000 }, async (t) => {
  const file = path.join(dir, "crashes.txt"), before = (await calls()).model.length; starts = 0;
  boot(file);
  assert.equal((await drive("three", "Show the time at /time")).state, "finished"); await halt();
  const points = readFileSync(file, "utf8").trim().split("\n");
  for (const kind of ["sandbox created", "sandbox ready", "agent started", "agent collected", "agent saved", "sandbox closed", "agent after", "gates after", "effect after", "review read"]) assert.ok(points.some((p) => p.startsWith(kind)), kind);
  assert.equal((await calls()).model.length - before, clean, "the same number of model calls as the undisturbed run");
  assert.equal(sh("git", ["rev-list", "--count", "main..factory/three/app"], product), "1", "one commit");
  assert.equal(sandboxes(), 0);
  t.diagnostic(`${points.length} kills, ${clean} model calls`);
});
test("killing the engine while it fetches packages chooses the same versions and leaves no sandbox", { timeout: 900_000 }, async () => {
  const file = path.join(dir, "crashes-packages.txt"), kept = new Home().at("packages"); rmSync(kept, { recursive: true, force: true });
  boot(file); assert.equal((await drive("four", "[package] Tell the time with a clock")).state, "finished"); await halt();
  const points = readFileSync(file, "utf8").trim().split("\n"); for (const kind of ["packages open", "packages chosen", "packages kept"]) assert.ok(points.some((p) => p.startsWith(kind)), kind);
  assert.equal(sandboxes(), 0); assert.match(sh("git", ["show", "factory/four/app:package.json"], product), /tiny-clock/);
});
test("the costs that LiteLLM kept for deleted keys are the same as in the log, with names", { timeout: 200_000 }, async () => {
  const { LiteLLM } = await import("../../src/runner/litellm.ts"), gateway = new LiteLLM(new Home()), since = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const ids = ["one", "flaw", "hidden", "three"], costs = await gateway.costs(since);
  for (const id of ids) {
    const mine = costs.filter((c) => c.run === id), log = (await store.events(id)).filter((e) => ["agent.finished", "gate.result"].includes(e.type)).reduce((a, e) => a + Number(e.data.cost_usd ?? 0), 0);
    assert.ok(log > 0 && Math.abs(mine.reduce((a, c) => a + c.usd, 0) - log) < 1e-6, `${id}: ${mine.reduce((a, c) => a + c.usd, 0)} and ${log}`);
    assert.ok(mine.every((c) => c.product === "demo" && c.stage && c.role && c.input > c.cache_read && c.cache_read > 0 && c.output > 0), JSON.stringify(mine[0]));
  }
  assert.ok(costs.some((c) => c.run === "flaw" && c.stage === "review")); assert.ok(costs.some((c) => c.run === "hidden" && c.stage === "define"));
  await store.saveCosts(costs); const known = new Map(costs.map((c) => [c.key, c])); assert.deepEqual((await gateway.costs(since, known)).length, costs.length);
  // An engine that was away for longer than the key lasted still reads the cost, and the same attempt goes on with a new end.
  const ask = async (way: string, body?: object) => (await fetch(`http://127.0.0.1:${port(4019)}${way}`, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${readFileSync(new Home().key("gateway.key"), "utf8").trim()}`, "content-type": "application/json" }, body: body && JSON.stringify(body) })).json() as any;
  const role = { ...loadDefinition(root).definition.roles.planner!, tools: [], minutes: 20 }, by = { run: "late", product: "demo", stage: "plan", role: "planner" }, { key } = await gateway.open("a-late", by, role);
  const call = async () => (await fetch(`http://127.0.0.1:${port(4019)}/v1/messages`, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify({ model: role.model, max_tokens: 9, messages: [{ role: "user", content: "hi" }] }) })).status;
  const info = async () => (await ask(`/key/list?team_id=factory&return_full_object=true&key_alias=${encodeURIComponent("demo late plan planner a-late")}`)).keys[0], left = async () => (Date.parse((await info()).expires) - Date.now()) / 60_000;
  assert.ok((await left()) > 75 && (await left()) < 81); assert.deepEqual((await info()).metadata, { ...by, reads: {} }, "a planner reads nothing outside"); assert.equal(await call(), 200); const paid = await gateway.finalSpend("a-late"); assert.ok(paid > 0);
  await ask("/key/update", { key, duration: "1s" }); await sleep(2500); assert.equal(await call(), 401); assert.equal(await gateway.finalSpend("a-late"), paid);
  assert.equal((await gateway.open("a-late", by, role)).key, key); assert.ok((await left()) > 75); assert.equal(await call(), 200); assert.ok((await info()).spend >= paid, "no new money"); await gateway.revoke("a-late");
});
test("every call is in the ledger once, with the price that the provider told and the result of its attempt", { timeout: 200_000 }, async () => {
  const { LiteLLM } = await import("../../src/runner/litellm.ts"), { ledgerOf } = await import("../../src/costs/ledger.ts"), gateway = new LiteLLM(new Home()), since = new Date(Date.now() - 86_400_000), ids = ["one", "flaw", "hidden", "three"];
  const read = async (size: number) => { const got = new Map<string, any>(); for await (const some of gateway.calls(since, new Map(), size)) { await store.saveCalls(some); for (const c of some) got.set(c.id, c); } return got; };
  const known = await Promise.all(ids.map(async (id) => { const run = (await store.run(id))!; return { run, d: (await store.definition(run.definition))!, events: await store.events(id) }; }));
  // LiteLLM writes the last calls of the test before this one a few seconds late.
  await sleep(10_000);
  const all = await read(200), kept = (await store.calls(null, ids)) as unknown as Call[]; assert.deepEqual([...(await read(7)).keys()].sort(), [...all.keys()].sort(), "small pages find the same calls"); assert.deepEqual(await store.calls(null, ids), kept, "nothing twice");
  const l = ledgerOf(new Date().toISOString().slice(0, 7), kept, known), runs = l.products.flatMap((p) => p.runs), costs = await gateway.costs(since.toISOString().slice(0, 10));
  for (const id of ids) {
    const r = runs.find((x) => x.id === id)!, daily = costs.filter((c) => c.run === id).reduce((a, c) => a + c.usd, 0);
    assert.ok(Math.abs(r.sum.usd - daily) < 1e-6, `${id}: ${r.sum.usd} and ${daily}`); assert.ok(r.attempts.length > 0 && r.attempts.every((a) => a.result !== "unknown"), `${id}: ${JSON.stringify(r.attempts.map((a) => [a.stage, a.result]))}`);
    const good = kept.filter((c) => c.run === id && c.ok); assert.ok(good.length > 0 && good.every((c) => c.charged === 0.0123 && c.provider === "PretendHost" && c.usd > 0 && c.usd !== c.charged && c.parts), JSON.stringify(good.find((c) => c.charged !== 0.0123)));
  }
  assert.ok(runs.find((r) => r.id === "one")!.attempts.some((a) => a.stage === "build" && a.passed === false && a.gates.some((g) => g.outcome === "fail")), "the attempt that was sent back"); assert.ok(runs.find((r) => r.id === "flaw")!.attempts.some((a) => a.stage === "review"));
  assert.doesNotMatch(JSON.stringify([l, kept]), /S3CRET|pretend-0001|sk-/, "no hidden text and no key");
  // An agent cannot write the price itself, and a price that nobody told stays unknown.
  const role = { ...loadDefinition(root).definition.roles.planner!, tools: [] }, { key } = await gateway.open("a-forged", { run: "forged", product: "demo", stage: "plan", role: "planner" }, role), lie = { charged_usd: 0, charged_by: "forged" };
  for (const stream of [true, false]) { const r = await fetch(`http://127.0.0.1:${port(4019)}/v1/messages`, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json", "x-litellm-spend-logs-metadata": JSON.stringify(lie) }, body: JSON.stringify({ model: role.model, max_tokens: 9, stream, litellm_metadata: { spend_logs_metadata: lie }, messages: [{ role: "user", content: "[no price]" }] }) }); assert.equal(r.status, 200); await r.text(); }
  await gateway.finalSpend("a-forged"); await gateway.revoke("a-forged");
  let forged: any[] = []; for (let n = 0; n < 60 && forged.length < 2; n++) { await sleep(500); forged = [...(await read(200)).values()].filter((c) => c.run === "forged"); }
  assert.deepEqual(forged.map((c) => [c.charged, c.provider, c.usd > 0]), [[null, "PretendHost", true], [null, "PretendHost", true]]);
});
