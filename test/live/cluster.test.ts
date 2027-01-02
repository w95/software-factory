// The factory in a real Kubernetes cluster, from an idea to a merged pull request. GitHub and the model's answers are pretend.
// The keys come from the vault, or with FACTORY_VAULT=file from secrets.env.
// Needs FACTORY_TEST_CLUSTER, the name of a cluster that may be used for this, and TEST_HOST, this machine's address as pods see it.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Live, Proof, Run } from "../../ui/src/types.ts";
import { pretendGitHub } from "../github/github.ts";

const cluster = process.env.FACTORY_TEST_CLUSTER, host = process.env.TEST_HOST ?? "172.17.0.1", dir = mkdtempSync(path.join(tmpdir(), "factory-cluster-")), root = path.join(dir, "factory"), skip = { skip: cluster ? false : "set FACTORY_TEST_CLUSTER to run this", timeout: 900_000 };
Object.assign(process.env, { FACTORY_HOME: path.join(dir, "home"), FACTORY_ANTHROPIC_URL: `http://${host}:9000/v1` });
const { Home } = await import("../../src/runner/home.ts"), { clusterDatabase, clusterUp, clusterVault } = await import("../../src/cluster.ts"), { loadDefinition } = await import("../../src/engine/definition.ts"), { Store } = await import("../../src/engine/store.ts"), { statusOf } = await import("../../src/engine/status.ts");
const VAULT = process.env.FACTORY_VAULT !== "file";
const kube = (...args: string[]) => execFileSync("kubectl", ["--context", cluster!, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim(), sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let hub: Awaited<ReturnType<typeof pretendGitHub>>, model: ChildProcess, way: Awaited<ReturnType<typeof clusterDatabase>>, store: InstanceType<typeof Store>;

before(async () => {
  if (!cluster) return;
  const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
  hub = await pretendGitHub({
    "src/server.mjs": `import { createServer } from "node:http";
function send(res, status, body) { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); }
export function handle(req, res) {
  const { pathname } = new URL(req.url, "http://localhost");
  if (pathname === "/version") return send(res, 200, { sha: "x" });
  return send(res, 404, { error: "Not found" });
}
export function start(port) { const s = createServer(handle); return new Promise((r) => s.listen(port, () => r(s))); }
`, "package.json": '{"type":"module","scripts":{"test":"node --test"}}', "test/version.test.mjs": 'import test from "node:test";import "../src/server.mjs";test("loads",()=>{});\n',
  }, { host, ci: (read) => ({ ok: !read("src/server.mjs").includes("/time") || read("src/server.mjs").includes("toISOString"), log: "no time\n##[error]failed" }) });
  hub.setKey(pair.publicKey.export({ type: "spki", format: "pem" }).toString());
  model = spawn(process.execPath, [path.join(import.meta.dirname, "model.mjs")], { stdio: "ignore" });
  cpSync(path.join(import.meta.dirname, "../../demo"), root, { recursive: true });
  for (const f of ["save", "check", "build"]) rmSync(path.join(root, `stages/${f}.yaml`));
  writeFileSync(path.join(root, "factory.yaml"), `name: test\ngithub: ${hub.url}\nlimits: { repair_rounds: 2, max_cost_usd: 5, context_chars: 24000 }\nagent: { harness: claude-code, model: claude-sonnet-5-6, budget_usd: 2, minutes: 10 }\npipelines: { change: [plan, build, ship] }\n`);
  // No tests of its own here, so that the CI system finds the mistake.
  writeFileSync(path.join(root, "stages/build.yaml"), "id: build\nrole: builder\noutput: change\nper: component\ngates: [{ id: loads, run: check, level: block }]\neffects: [pull-request]\n");
  writeFileSync(path.join(root, "stages/ship.yaml"), "id: ship\noutput: change_set\nper: phase\ngates: [{ id: pull-request, check: pull-request, level: block, watch: true }]\napproval: always\neffects: [merge]\nrepairs: build\n");
  writeFileSync(path.join(root, "products/demo.yaml"), 'id: demo\ntitle: Demo\norigin: existing\ncomponents:\n  app: { kind: web, repository: acme/shop, commands: { check: node --check src/server.mjs } }\n');
  const home = new Home(); mkdirSync(home.dir, { recursive: true }); writeFileSync(home.at("secrets.env"), "ANTHROPIC_API_KEY=sk-pretend-0001\nUNUSED_KEY=not-for-the-gateway\n");
  writeFileSync(home.at("github-app.json"), JSON.stringify({ id: 77, slug: "f", key: pair.privateKey.export({ type: "pkcs1", format: "pem" }) }));
  // As if an earlier setup had left its keys next to the engine.
  kube("create", "namespace", "factory"); kube("create", "secret", "generic", "-n", "factory", "engine-keys", "--from-literal=secrets.env=OLD=1", "--from-literal=old.key=1");
  await clusterUp(home, loadDefinition(root).definition, cluster, (l) => console.log(`# ${l}`));
  way = await clusterDatabase(home, cluster); store = new Store(way.url); await store.migrate();
}, { timeout: 900_000 });
after(async () => { model?.kill(); await store?.close(); way?.close(); await hub?.close(); });

test("an idea becomes a merged pull request, although the engine is replaced twice", skip, async () => {
  const { definition: d, version } = loadDefinition(root); d.features.one = { id: "one", title: "Show the time at /time", product: "demo" };
  const id = `run-${Date.now().toString(36)}`; await store.saveDefinition(`${version}${id}`, d); await store.createRun({ id, definition: `${version}${id}`, pipeline: "change", product: "demo", feature: "one" });
  const done = new Set<string>(), end = Date.now() + 800_000; let killed = 0, most = 0;
  for (;;) {
    const events = await store.events(id), s = statusOf(events);
    if (["finished", "stopped", "failed"].includes(s.state)) { assert.equal(s.state, "finished", s.detail); break; }
    assert.ok(Date.now() < end, `stuck: ${JSON.stringify(s)}`);
    for (const w of s.waiting) if (!done.has(w.topic)) { assert.equal(w.why, "approval", w.reason); done.add(w.topic); await store.addDecision(id, w.topic, w.workflow, { id: `${id} ${w.topic}`, decision: "approve", artifact: w.artifact, by: "test", note: "" }); }
    const started = events.filter((e) => e.type === "agent.started").length;
    if (killed < 2 && started > killed) { await sleep(6000); kube("delete", "pod", "-n", "factory", "-l", "app=engine", "--force", "--grace-period=0"); killed++; }
    most = Math.max(most, kube("get", "pods", "-n", "factory-sandboxes", "-o", "name").split("\n").filter(Boolean).length);
    await sleep(1000);
  }
  const events = await store.events(id), made = events.filter((e) => e.type === "agent.finished");
  assert.equal(killed, 2); assert.equal(made.length, 3, "a plan, a change and one repair"); assert.ok(most >= 1);
  assert.match(hub.git(["show", "main:src/server.mjs"]), /toISOString/); assert.equal(hub.pulls.length, 1); assert.equal(hub.pushes.length, 2);
  assert.match((made.at(-1)!.data as any).artifact.body.summary, /internet=000 realkeys=0/);
  for (let n = 0; n < 60 && kube("get", "pods", "-n", "factory-sandboxes", "-o", "name"); n++) await sleep(1000);
  assert.equal(kube("get", "pods", "-n", "factory-sandboxes", "-o", "name"), "", "no sandbox is left");
});
test("the page in the cluster shows the run and its evidence, and only with the key", skip, async () => {
  const way = spawn("kubectl", ["--context", cluster!, "port-forward", "-n", "factory", "svc/web", ":80"], { stdio: ["ignore", "pipe", "inherit"] });
  try {
    const port = await new Promise<string>((ok) => way.stdout!.on("data", (x) => { const m = String(x).match(/127\.0\.0\.1:(\d+)/); if (m) ok(m[1]!); })), at = `http://127.0.0.1:${port}`, key = readFileSync(new Home().at("web.key"), "utf8");
    for (const p of ["/", "/data"]) assert.equal((await fetch(at + p)).status, 401, p);
    const cookie = (await fetch(`${at}/?key=${key}`, { redirect: "manual" })).headers.get("set-cookie")!.split(";")[0]!, go = async (p: string) => { const r = await fetch(at + p, { headers: { cookie } }); assert.equal(r.status, 200, p); return r; }, read = async <T>(p: string) => (await go(p)).json() as Promise<T>;
    // The page itself is the same for everybody. What it shows comes from these addresses.
    assert.match(await (await go("/")).text(), /<html[^>]* data-factory/);
    const all = await read<Live>("/data"), run = all.runs.find((x) => x.state === "finished" && x.product === "demo"); assert.equal(all.engine, true); assert.ok(run, "the finished run is in the list"); assert.equal(run.merged, true);
    const whole = await read<Run>(`/data/runs/${run.id}`), saved = whole.evidence ?? []; assert.equal(whole.state, "finished"); assert.equal(whole.merged, true); assert.ok(whole.pull); assert.ok(saved.some((x) => x.name === "Patch"));
    for (const x of saved) { const file: Proof = await read(`/data/runs/${run.id}/evidence/${x.id}`); assert.equal(file.name, x.name); assert.equal(file.intact, true, `${x.name} is the same as when it was saved`); assert.ok(file.files?.length || file.talk?.length || file.text !== undefined, x.name); }
    assert.doesNotMatch(kube("get", "deploy", "-n", "factory", "web", "-o", "yaml"), /engine-keys|gateway-keys/);
  } finally { way.kill(); }
});
test("the engine reads its keys from the vault with its own identity, and changes nothing there", { ...skip, skip: skip.skip || (VAULT ? false : "not with FACTORY_VAULT=file") }, async () => {
  const held = Object.keys(JSON.parse(kube("get", "secret", "-n", "factory", "engine-keys", "-o", "jsonpath={.data}")));
  assert.ok(!held.includes("secrets.env") && !held.includes("github-app.json"), "no service key is kept next to the engine"); assert.ok(!held.includes("old.key"), "nothing of an earlier setup is left");
  const log = kube("logs", "-n", "factory", "deploy/openbao").split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l)).filter((l) => l.type === "response");
  assert.ok(log.some((l) => l.auth?.display_name === "kubernetes-factory-engine" && l.request.path === "kv/data/factory/GITHUB_APP"), "the log says who read which key");
  assert.doesNotMatch(JSON.stringify(log), /sk-pretend-0001|BEGIN RSA/);
  const way = await clusterVault(new Home(), cluster!);
  try { await way.vault.write("ANTHROPIC_API_KEY", "sk-pretend-0002"); await way.vault.write("ANTHROPIC_API_KEY", "sk-pretend-0001"); assert.equal((await way.vault.read("ANTHROPIC_API_KEY"))!.version, 3); } finally { way.close(); }
  // It opens by itself after a restart, with the same keys.
  kube("delete", "pod", "-n", "factory", "-l", "app=openbao", "--force", "--grace-period=0"); kube("rollout", "status", "-n", "factory", "deploy/openbao", "--timeout=120s");
  const again = await clusterVault(new Home(), cluster!);
  try { assert.equal((await again.vault.all()).ANTHROPIC_API_KEY, "sk-pretend-0001"); } finally { again.close(); }
});
test("a sandbox reaches only the gateway, and the gateway holds only its own keys", skip, async () => {
  assert.equal(kube("get", "secret", "-n", "factory", "gateway-keys", "-o", "jsonpath={.data}").includes("UNUSED"), false);
  const pod = "fence", ip = (s: string, ns: string) => kube("get", "svc", "-n", ns, s, "-o", "jsonpath={.spec.clusterIP}");
  // Without the fence inside the pod, so this tests the second one alone.
  kube("run", pod, "-n", "factory-sandboxes", "--image=factory/claude-code:2", "--image-pull-policy=Never", "--restart=Never", "--command", "--", "sleep", "300");
  try {
    kube("wait", "-n", "factory-sandboxes", `pod/${pod}`, "--for=condition=Ready", "--timeout=120s"); await sleep(5000);
    const reach = (a: string) => { try { return kube("exec", "-n", "factory-sandboxes", pod, "--", "bash", "-c", `timeout 4 bash -c '</dev/tcp/${a}' 2>/dev/null && echo yes || echo no`); } catch (e) { return String(e); } };
    assert.equal(reach(`${ip("gateway", "factory")}/4000`), "yes"); assert.equal(reach(`${ip("postgres", "factory")}/5432`), "no"); if (VAULT) assert.equal(reach(`${ip("openbao", "factory")}/8200`), "no"); assert.equal(reach(`${ip("opensandbox-server", "opensandbox-system")}/80`), "no"); assert.equal(reach(`${ip("kubernetes", "default")}/443`), "no"); assert.equal(reach(`${host}/9000`), "no");
  } finally { kube("delete", "pod", "-n", "factory-sandboxes", pod, "--force", "--grace-period=0"); }
});
// Through the engine's own code, in the engine's pod. It needs the internet: the package registry of npm.
test("a sandbox has gVisor's kernel, and gets out only to the hosts it was given", { ...skip, skip: skip.skip || (process.env.FACTORY_ISOLATION === "container" ? "not with FACTORY_ISOLATION=container" : false) }, () => {
  // Only for a test machine whose network signs HTTPS again with its own certificate: a file with that certificate.
  const ca = process.env.FACTORY_TEST_CA ? `echo ${readFileSync(process.env.FACTORY_TEST_CA).toString("base64")} | base64 -d > /tmp/ca.pem; export CURL_CA_BUNDLE=/tmp/ca.pem NODE_EXTRA_CA_CERTS=/tmp/ca.pem; ` : "";
  const ask = `${ca}c() { curl -s -m 8 -o /dev/null -w '%{http_code} ' "$@" || true; }; uname -r; c https://registry.npmjs.org/; c https://example.com/; c --noproxy '*' https://registry.npmjs.org/; timeout 20 npm view left-pad version --fetch-retries=0 2>/dev/null; s=$(date +%s); getent hosts example.com; echo waited $(( $(date +%s) - s ))`;
  const script = `import { OpenSandbox } from "/factory/src/runner/sandbox.ts";
const o = new OpenSandbox(), made = { image: "factory/claude-code:2", seconds: 300, gateway: null };
for (const hosts of [["registry.npmjs.org"], []]) { const b = await o.create("way-out-" + hosts.length, { ...made, hosts }); try { console.log("ANSWER " + JSON.stringify((await b.run(${JSON.stringify(ask)}, { seconds: 100 })).output.split(/\\s+/))); } finally { await b.close(); } }
process.exit(0);`;
  const out = kube("exec", "-n", "factory", "deploy/engine", "--", "node", "--input-type=module", "-e", script), [open, closed] = [...out.matchAll(/^ANSWER (.*)$/gm)].map((m) => JSON.parse(m[1]!) as string[]);
  // A name that cannot be looked up must fail at once, not after a wait.
  for (const a of [open!, closed!]) assert.ok(Number(a.at(-1)) <= 1, `waited ${a.at(-1)} s for a name`);
  assert.match(open![0]!, /gvisor/); assert.deepEqual(open!.slice(1, 4), ["200", "000", "000"]); assert.match(open![4]!, /^1\./);
  assert.match(closed![0]!, /gvisor/); assert.deepEqual(closed!.slice(1, 4), ["000", "000", "000"]);
  assert.match(kube("logs", "-n", "factory", "deploy/exit"), /refused "example\.com:443": not allowed/);
});
// Also through the engine's own code. The key is made up, and the address is a public one that ignores it.
test("a sandbox uses a test key that it never has, only for the approved requests", { ...skip, skip: skip.skip || (!VAULT || process.env.FACTORY_ISOLATION === "container" ? "needs the vault and gVisor" : false) }, async () => {
  const KEY = "made-up-key-of-the-cluster-test", HOST = "registry.npmjs.org", way = await clusterVault(new Home(), cluster!); try { await way.vault.writeTestKey("demo", "CLUSTER_TEST_KEY", KEY, HOST); } finally { way.close(); }
  const ask = `c() { curl -s -m 20 -o /dev/null -w '%{http_code} ' "$@" || true; }; c https://${HOST}/left-pad; c https://${HOST}/right-pad; c -X DELETE https://${HOST}/left-pad; node --no-warnings -e 'fetch("https://${HOST}/left-pad").then(r=>console.log(r.status),()=>console.log("no"))'; timeout 4 bash -c "</dev/tcp/$EXIT_ADDRESS/3129" 2>/dev/null && echo reached || echo closed; echo "$CLUSTER_API_KEY"; (env; cat /task/* 2>/dev/null) | grep -c ${KEY}`;
  const script = `import { lookup } from "node:dns/promises";
import { OpenSandbox } from "/factory/src/runner/sandbox.ts"; import { Loans, keyEnv, keyFiles } from "/factory/src/runner/loans.ts"; import { Home } from "/factory/src/runner/home.ts"; import { OpenBao, openVault } from "/factory/src/runner/vault.ts";
const home = new Home(); home.prepare(); await openVault(home); const vault = new OpenBao(home, "engine"), key = process.env.FACTORY_EXIT_KEY, loans = new Loans({ home, read: (p, n) => vault.readTestKey(p, n), exitKey: key });
const use = { host: "${HOST}", name: "CLUSTER_TEST_KEY", variable: "CLUSTER_API_KEY", header: "x-made-up-key: {key}", requests: ["GET /left-pad"], most: 5 }, id = "keyed-" + Date.now();
const loan = await loans.lend(id, "demo", [use]), b = await new OpenSandbox().create(id, { image: "factory/claude-code:2", seconds: 300, gateway: null, hosts: [use.host], keys: { id, hosts: [use.host] } });
try { await b.write(keyFiles(key)); const r = await b.run(${JSON.stringify(ask)}, { seconds: 100, env: { ...keyEnv([use]), EXIT_ADDRESS: (await lookup(process.env.FACTORY_EXIT_HOST, 4)).address } }); console.log("ANSWER " + JSON.stringify(r.output.split(/\\s+/))); } finally { console.log("LOG " + JSON.stringify((await loan.end()).log)); await b.close(); }
process.exit(0);`;
  const out = kube("exec", "-n", "factory", "deploy/engine", "--", "node", "--input-type=module", "-e", script), answer = JSON.parse(out.match(/^ANSWER (.*)$/m)![1]!) as string[], log = JSON.parse(JSON.parse(out.match(/^LOG (.*)$/m)![1]!));
  assert.deepEqual(answer.filter(Boolean), ["200", "403", "403", "200", "closed", "the-factory-adds-the-real-key", "0"]); assert.deepEqual(log.requests.map((c: any) => c.answer.slice(0, 7)), ["200", "refused", "refused", "200"]); assert.equal(log.complete, true);
  assert.doesNotMatch(kube("logs", "-n", "factory", "deploy/exit") + kube("logs", "-n", "factory", "deploy/engine") + out, new RegExp(KEY));
});
