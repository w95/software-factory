// The map of an existing product: its form, its checks with a real repository and a pretend sandbox, and a whole run with a real engine.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parse, stringify } from "yaml";
import { MAP_CHECKS } from "../src/engine/checks.ts";
import { loadDefinition } from "../src/engine/definition.ts";
import { mappedProduct, productFile, readProductFile, wrongIn } from "../src/engine/mapped.ts";
import { refusal } from "../src/engine/survey.ts";
import type { AgentInput, Body, GateInput, Product } from "../src/engine/types.ts";
import { MAPPED } from "../src/fake/fake.ts";
import { isPrivate, mapErrors, mapInWords, showsSecret } from "../src/quality/map.mjs";
import { Repos } from "../src/runner/git.ts";
import { Home } from "../src/runner/home.ts";
import { writePrompt } from "../src/runner/prompt.ts";
import type { Box, Sandboxes } from "../src/runner/sandbox.ts";
import { mapTried } from "../src/runner/survey.ts";
import { tally } from "../src/runner/tally.ts";
import { web } from "../src/web/server.ts";
import type { Live, Run } from "../ui/src/types.ts";
import { ADMIN, examples, lab } from "./lab.ts";

const db = { skip: ADMIN ? false : "set DATABASE_URL to run this", timeout: 120_000 };
const SURVEY = { id: "old", title: "Old notes", origin: "existing", survey: { repositories: ["owner/notes"], hosts: ["registry.test"] } };
/** The example factory with one more product. */
function factory(product: object = SURVEY, change: (dir: string) => void = () => {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "factory-")); cpSync(examples, dir, { recursive: true }); writeFileSync(path.join(dir, "products/old.yaml"), stringify(product)); change(dir); return dir;
}
/** What a folder needs to read requests: the role that sorts them, and a server that the gateway holds to the named repositories. */
const sorter = (dir: string) => { writeFileSync(path.join(dir, "roles/sorter.md"), "---\ntools: []\n---\nYou sort.\n"); writeFileSync(path.join(dir, "tools.yaml"), `${readFileSync(path.join(dir, "tools.yaml"), "utf8")}  limit: repositories\n`); };
const packagesGate = (dir: string) => { for (const f of ["plan", "build"]) { const s = path.join(dir, `stages/${f}.yaml`), t = readFileSync(s, "utf8"), gate = "gates:\n  - { id: packages, check: packages, level: block }\n"; writeFileSync(s, t.includes("gates:\n") ? t.replace("gates:\n", gate) : t + gate); } };
const load = (product?: object, change?: (dir: string) => void) => loadDefinition(factory(product, change)).definition;
const OLD: Product = { ...readProductFile("old", stringify(SURVEY)), components: { app: readProductFile("old", stringify(SURVEY)).components.notes! } };
const wrong = (change: (m: any) => void) => { const m = structuredClone(MAPPED) as any; change(m); return wrongIn(OLD, m).join("\n"); };

test("a product without a map has one component for each repository, and nothing else", () => {
  const p = load({ ...SURVEY, survey: { ...SURVEY.survey, repositories: ["owner/notes", "other/Notes", "owner/Web.App"], image: "x:1" } }).products.old!;
  assert.deepEqual(Object.entries(p.components).map(([id, c]) => [id, c.kind, c.repository, c.image, c.commands]), [["notes", "other", "owner/notes", "x:1", {}], ["other-notes", "other", "other/Notes", "x:1", {}], ["web-app", "other", "owner/Web.App", "x:1", {}]]);
  assert.throws(() => load({ ...SURVEY, components: { app: { kind: "web", repository: "a/b" } } }), /has "components" and "survey"/);
  assert.throws(() => load({ ...SURVEY, survey: undefined }), /at least one component is required/); assert.throws(() => load({ ...SURVEY, origin: "new" }), /only a product with "origin: existing"/);
  assert.throws(() => load({ ...SURVEY, research: { repositories: ["a/b"] } }), /"research" comes after the map/); assert.throws(() => load({ ...SURVEY, survey: { repositories: [] } }), /name at least one/);
  for (const bad of ["https://github.com/a/b", "a", "a/b/c", "a/..", "--upload-pack=x/y"]) assert.throws(() => load({ ...SURVEY, survey: { repositories: [bad] } }), /is not a name like owner\/repository/, bad);
  for (const bad of ["https://pypi.org", "*", "pypi.org/simple", "-x"]) assert.throws(() => load({ ...SURVEY, survey: { repositories: ["a/b"], hosts: [bad] } }), /is not the name of a package registry/, bad);
  assert.throws(() => load({ ...SURVEY, survey: { repositories: ["a/b", "A/B"] } }), /named twice/); assert.throws(() => load({ ...SURVEY, survey: "x" }), /must be a mapping/); assert.throws(() => load({ ...SURVEY, survey: { repositories: ["a/b"], token: "x" } }), /unknown field "token"/);
});
test("the stage that makes a map cannot lose its checks or its approval", () => {
  const edit = (file: string, from: string | RegExp, to: string) => () => load(SURVEY, (dir) => { const f = path.join(dir, file), t = readFileSync(f, "utf8"); assert.notEqual(t.replace(from, to), t); writeFileSync(f, t.replace(from, to)); });
  assert.throws(edit("stages/survey.yaml", "approval: always", "approval: never"), /a person approves the map/); assert.throws(edit("stages/survey.yaml", "approval: always", "approval: always\neffects: [branch]"), /it has no effects/);
  assert.throws(edit("stages/survey.yaml", "level: overridable", "level: warn"), /needs the gate \{ id: map-tried/); assert.throws(edit("stages/survey.yaml", /  - \{ id: map-tried.*\n/, ""), /needs the gate \{ id: map-tried/);
  assert.throws(edit("stages/build.yaml", "gates:", "gates:\n  - { id: map-tried, check: map-tried, level: overridable }"), /belongs to a stage that outputs component_map/);
  assert.throws(edit("factory.yaml", "onboard: [survey]", "onboard: [survey, plan]"), /only stage of its path/);
});
test("nobody can start a change on a product without a map, and nobody maps it twice", () => {
  const d = load(); assert.equal(refusal(d, "old", "onboard"), null); assert.equal(refusal(d, "notes", "fix"), null);
  assert.match(refusal(d, "old", "fix")!, /Nobody has mapped "old" yet.*Start "onboard" first/); assert.match(refusal(d, "notes", "onboard")!, /has its components already/);
  const cli = (...args: string[]) => spawnSync(process.execPath, [path.join(import.meta.dirname, "../src/cli.ts"), ...args], { encoding: "utf8", env: { ...process.env, DATABASE_URL: "postgres://127.0.0.1:1/none" } }), r = cli("start", "fix", "--product", "old", "--root", factory());
  assert.equal(r.status, 2); assert.match(r.stderr, /Nobody has mapped "old" yet/);
});

test("a map is read strictly, and a gap has to be said", () => {
  assert.equal(wrong(() => {}), "");
  assert.match(wrong((m) => { m.unknown.shift(); }), /it has no "deploys"\. Say so openly/); assert.match(wrong((m) => { delete m.components[0].commands.test; }), /it has no "test"/);
  assert.match(wrong((m) => { m.components[0].quote = ""; }), /copy the exact words/); assert.match(wrong((m) => { m.components[0].settings[0].quote = "process.env.OTHER ?? 20"; }), /must hold the name PAGE_SIZE/);
  assert.match(wrong((m) => { m.components[0].repository = "other/notes"; }), /use one of owner\/notes/); assert.match(wrong((m) => { m.components[0].file = "/work/app/../etc/passwd"; }), /use the full path/); assert.match(wrong((m) => { m.components[0].file = "/work/other/x.md"; }), /there is no \/work\/other/);
  assert.match(wrong((m) => { m.components.push(structuredClone(m.components[0])); }), /web is used twice/); assert.match(wrong((m) => { m.extra = 1; }), /unknown field "extra"/); assert.match(wrong((m) => { m.components[0].packages.hosts = ["evil.example"]; }), /unknown field "hosts"/);
  assert.match(wrong((m) => { delete m.components[0].uses[0].outside; }), /no component provides mail-api/); assert.match(wrong((m) => { m.components[0].provides = [{ name: "mail-api", file: "/work/app/README.md", quote: "Notes are only" }]; }), /provided by web, so it is not outside/);
  assert.match(wrong((m) => { m.left_out.push({ path: "/work/app/package.json", why: "x" }); }), /holds a file that a component lists/);
  for (const odd of [null, [], "x", {}, { components: [null], left_out: [1], unknown: {} }, { components: [{ commands: 5, uses: [null], settings: [{}], running: [] }] }, { components: [{ id: 5, start: 1, packages: "x", commands: { a: null } }], left_out: [], unknown: [] }]) { assert.ok(mapErrors(odd as never, { app: "owner/notes" }).length, JSON.stringify(odd)); assert.equal(typeof mapInWords(odd as never), "string"); }
});
test("the rules of the loader hold for a map too", () => {
  assert.match(wrong((m) => { m.components[0].kind = "website"; }), /the product file made from this map: web kind/); assert.match(wrong((m) => { m.components[0].start.port = 80; }), /start\.port: use a number from 1024/);
  assert.match(wrong((m) => { m.components[0].packages.add = "npm install"; }), /say with \{names\}/); assert.match(wrong((m) => { m.components[0].packages.lock = "yarn.lock"; }), /must hold the lock file/);
  assert.match(wrongIn({ ...OLD, survey: { ...OLD.survey!, hosts: [] } }, MAPPED).join(), /"packages" must be null, because the survey names no package registry/);
});
test("no value of a secret gets into a map, and no message repeats one", async () => {
  const KEY = ["sk", "live", "4f9a8b7c6d5e4f3a2b1c"].join("_"), says = (change: (m: any) => void) => { const r = wrong(change); assert.match(r, /secret/); assert.ok(!r.includes(KEY) && !r.includes("hunter2"), r); return r; };
  says((m) => { m.components[0].about = `It uses ${KEY}`; }); says((m) => { m.components[0].secrets[0].quote = `MAIL_KEY = "${KEY}"`; }); says((m) => { m.components[0].commands.test.run = "DB_PASSWORD=hunter2 npm test"; }); says((m) => { m.components[0][KEY] = KEY; });
  says((m) => { m.components[0].settings[1] = { ...m.components[0].settings[1], name: "DB_PASSWORD", value: "hunter2", quote: "process.env.DB_PASSWORD" }; }); assert.match(wrong((m) => { m.components[0].secrets[0].test = "hunter2"; }), /only an invented value with the word "test"/);
  for (const f of [".env", "a/.env.sample", "prod.env", "certs/x.pem", ".npmrc", "config/id_rsa", "secrets.yaml", "infra/prod.tfvars", ".aws/credentials"]) { assert.equal(isPrivate(f), true, f); assert.match(wrong((m) => { m.components[0].file = `/work/app/${f}`; }), /nothing may be quoted from it/, f); }
  for (const f of ["src/env.ts", "environment.yml", "docs/secrets.md", "src/keys.py", "package.json"]) assert.equal(isPrivate(f), false, f);
  for (const t of ['SECRET_KEY = os.getenv("SECRET_KEY", "")', "password: ${DB_PASSWORD}", "token = request.headers.get('x')", "API_KEY: {{ api_key }}", "TOKEN_TTL=3600", "const token = process.env.TOKEN", "postgres://$USER:$PASSWORD@db/x", "https://pypi.org/simple", "password: string", "secrets.GITHUB_TOKEN"]) assert.equal(showsSecret(t), false, t);
  for (const t of ["POSTGRES_PASSWORD: s3cr3tvalue", 'api_key = "abcdef123456"', "postgres://app:pa55word@db/x", "-----BEGIN RSA PRIVATE KEY-----", `ghp_${"a1".repeat(12)}`]) assert.equal(showsSecret(t), true, t);
  const gate = await MAP_CHECKS["map-valid"]!({ artifact: { body: MAPPED }, product: OLD } as never); assert.equal(gate.pass, true, gate.detail);
});
test("the product file holds what the map proves, names what is open, and the factory's loader takes it", () => {
  const m = structuredClone(MAPPED) as any; m.code = { app: "c0ffee" }; m.components[0].about = "Notes.\ncomponents: { evil: {} }"; m.components[0].settings.push({ name: "OPENAI_MODEL", value: "x", file: "/work/app/src/store.mjs", quote: "process.env.OPENAI_MODEL" });
  const text = productFile(OLD, m, "run r"), c = readProductFile("old", text).components.web!; assert.deepEqual(Object.keys(readProductFile("old", text).components), ["web"], "words of the repository stay in their comment");
  assert.deepEqual([c.kind, c.repository, c.ci, c.commands, c.uses, c.start!.port, c.packages!.hosts], ["web", "owner/notes", "github", { test: "node --test" }, [], 8080, ["registry.test"]]);
  assert.deepEqual(c.env, { PAGE_SIZE: { secret: false, value: "20", test: null, production: null }, LOG_FILE: { secret: false, value: null, test: null, production: null }, MAIL_KEY: { secret: true, value: null, test: "test-key", production: null } });
  for (const x of [/owner\/notes was read at c0ffee/, /# Not known: version: No address/, /# Not known: owner: /, /# Uses from outside of this product: mail-api/, /# The code also reads OPENAI_MODEL/, /# Migrations: \/work\/app\/migrations/]) assert.match(text, x);
  assert.ok(!/^\s*live:/m.test(text)); assert.match(mapInWords(m), /commands|Commands/); assert.match(mapInWords(MAPPED), /src\/store\.mjs says: "process\.env\.MAIL_KEY"/);
});
test("requests can come before the map, and the product file keeps them", () => {
  const requests = { github: ["owner/notes"], sorter: "sorter" }, root = factory({ ...SURVEY, requests }, sorter), p = loadDefinition(root).definition.products.old!; assert.deepEqual([p.requests, p.survey!.repositories], [requests, ["owner/notes"]]);
  assert.throws(() => load({ ...SURVEY, requests }), /no role file roles\/sorter\.md/, "its own rules hold before the map too");
  const old: Product = { ...OLD, requests }; assert.deepEqual(wrongIn(old, MAPPED), [], "the agent cannot repair them, so they are no fault of a map"); assert.deepEqual(Object.keys(mappedProduct(old, MAPPED).components), ["web"]);
  const text = productFile(old, MAPPED); assert.deepEqual(parse(text).requests, requests); assert.ok(!("requests" in parse(productFile(OLD, MAPPED))));
  // The whole folder takes the file, once it has the gate that every product with packages needs.
  packagesGate(root); assert.deepEqual(loadDefinition(root, { "products/old.yaml": text }).definition.products.old!.requests, requests);
});
test("the surveyor is told where the code is, what can be reached and what never to write", () => {
  const ask = (product: Product) => writePrompt({ product, output: "component_map", stage: "survey", role: "surveyor", settings: { text: "Map it." }, feature: {}, earlier: {}, component: null, phase: null, previous: null, feedback: null, context: { notes: [] } } as unknown as AgentInput);
  const t = ask(OLD); for (const x of [/\/work\/app is owner\/notes/, /only registry\.test/, /Never write the value of a secret/, /untrusted/, /"left_out"/, /Never invent a command/]) assert.match(t, x);
  assert.match(ask({ ...OLD, survey: { ...OLD.survey!, hosts: [] } }), /it must be null here/);
});

test("how many tests ran is read from what the program says", () => {
  const is = (text: string, passed: number, failed: number, broken = 0, names: string[] = []) => assert.deepEqual(tally(text), { passed, failed, broken, names }, text);
  is("FAILED a/test_x.py::test_one - assert 1\n=== 1 failed, 10 passed, 2 skipped in 0.10s ===", 10, 1, 0, ["a/test_x.py::test_one"]); is("1453 passed in 92.14s (0:01:32)", 1453, 0); is("3 failed, 1450 passed, 12 subtests passed in 92.14s (0:01:32)", 1450, 3); is("ERROR a.py\n1 error in 0.21s", 0, 0, 1); is("\u001b[32m=== \u001b[32m3 passed\u001b[0m\u001b[32m in 0.1s\u001b[0m ===", 3, 0);
  is("FAIL: test_a (x.T.test_a)\nRan 5 tests in 0.1s\n\nFAILED (failures=1, skipped=1)", 3, 1, 0, ["test_a (x.T.test_a)"]); is("ERROR: x (unittest.loader._FailedTest.x)\nRan 1 test in 0.0s\n\nFAILED (errors=1)", 0, 0, 1, ["x (unittest.loader._FailedTest.x)"]);
  is("not ok 2 - adds\n# tests 3\n# pass 2\n# fail 1\n# cancelled 0", 2, 1, 0, ["adds"]); is("Tests:       1 failed, 1 skipped, 5 passed, 7 total", 5, 1); is("      Tests  1 failed | 5 passed (6)\n   Duration  1s", 5, 1); is("  5 passing (10ms)\n  1 failing", 5, 1); is("  1 failed\n  5 passed (3.2s)", 5, 1);
  is("test a::b ... FAILED\ntest result: FAILED. 5 passed; 1 failed; 0 ignored\ntest result: ok. 2 passed; 0 failed", 7, 1, 0, ["a::b"]); is("ok  \ta/b\t0.01s\n--- FAIL: TestX (0.00s)\nFAIL\ta/c\t0.01s", 1, 1, 0, ["TestX"]); is("5 examples, 1 failure, 1 pending\nrspec ./a_spec.rb:3 # x", 3, 1, 0, ["./a_spec.rb:3"]);
  is("Tests run: 2, Failures: 0, Errors: 0, Skipped: 0, Time elapsed: 0.1 s - in A\n[ERROR] Tests run: 7, Failures: 1, Errors: 1, Skipped: 1", 4, 2); is("OK (5 tests, 9 assertions)", 5, 0); is("Tests: 5, Assertions: 9, Errors: 1, Failures: 1.", 3, 2); is("Passed!  - Failed:     0, Passed:     5, Skipped:     0, Total:     5", 5, 0);
  for (const none of ["", "all good", "echo 12 tests passed", "done in 3s"]) assert.equal(tally(none), null, none);
});

const sh = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" });
const CODE: Record<string, string> = {
  "README.md": "# Notes\n\nNotes are only\nfor yourself.\n", "package.json": '{ "scripts": { "test": "node --test" } }\n', "package-lock.json": "{}\n", Dockerfile: 'FROM node\nRUN npm ci\nCMD ["node", "src/server.mjs"]\n', ".github/workflows/test.yml": "on: push\n",
  "src/store.mjs": "const size = process.env.PAGE_SIZE ?? 20, log = process.env.LOG_FILE, key = process.env.MAIL_KEY;\nconst to = 'https://mail.example/v1';\n", "src/server.mjs": "import './store.mjs';\n", "migrations/1.sql": "CREATE TABLE notes (id int);\n", "docs/package.json": "{}\n", "docs/conf.mjs": "process.env.DOCS_ONLY\n",
};
interface Ran { command: string; hosts: string[]; gateway: unknown; files: string[]; env: Record<string, string>; }
/** The check with a real repository. The sandbox is pretend: "says" gives the answer to what runs in it. */
async function tried(o: { code?: Record<string, string>; map?: (m: any) => void; says?: (script: string) => { code: number; output: string }; install?: { code: number; output: string } } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "factory-survey-")), repo = path.join(dir, "repo"); mkdirSync(repo); sh(repo, "init", "-q", "-b", "main");
  for (const [f, t] of Object.entries({ ...CODE, ...o.code })) { mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); writeFileSync(path.join(repo, f), t); }
  symlinkSync("/etc/passwd", path.join(repo, "link.mjs")); sh(repo, "add", "-A"); sh(repo, "commit", "-qm", "x"); const commit = sh(repo, "rev-parse", "HEAD").trim();
  // What comes later must not count: the agent has not seen it.
  writeFileSync(path.join(repo, "later.mjs"), "process.env.LATER\n"); sh(repo, "add", "-A"); sh(repo, "commit", "-qm", "later");
  const home = new Home(path.join(dir, "home")); home.prepare(); home.fromFile = () => ({}); writeFileSync(home.at("vault.kind"), "file");
  const ran: Ran[] = []; let open = 0, most = 0;
  const sandboxes: Sandboxes = { find: async () => null, sweep: async () => {}, create: async (_, x) => {
    most = Math.max(most, ++open); const files: Record<string, string> = {};
    return { id: "x", start: async () => {}, close: async () => { open--; }, read: async (f) => files[f] ?? null, bytes: async () => null, address: async () => "", write: async (w) => { for (const [k, v] of Object.entries(w)) files[k] = String(v); },
      run: async (command, e = {}) => {
        const name = command.match(/\/task\/(\w+)\.sh/)?.[1], what = name ? files[`/task/${name}.sh`]! : command.replace(/^cd '[^']+' && /, ""); ran.push({ command: what, hosts: x.hosts, gateway: x.gateway, files: Object.keys(files), env: e.env ?? {} });
        if (what === "npm ci") return o.install ?? { code: 0, output: "" }; if (!name) return { code: 0, output: "" };
        const r = (o.says ?? (() => ({ code: 0, output: "# tests 3\n# pass 3\n# fail 0" })))(what); files[`/task/${name}.end`] = r.output; return { code: r.code, output: "" };
      } } as Box;
  } };
  const body = structuredClone(MAPPED) as any; body.code = { app: commit }; for (const c of body.components) c.repository = "./repo"; o.map?.(body);
  const product: Product = { ...OLD, components: { app: { ...OLD.components.app!, repository: "./repo" } } };
  const r = await mapTried({ home, repos: new Repos(home, dir), sandboxes, gateway: null as never, gatewayHost: async () => "" })({ artifact: { type: "component_map", hash: "h", body: body as Body }, product, failed: [], key: "run/survey#1/1/map-tried", stage: { id: "survey" }, allow_hosts: ["elsewhere.example"] } as unknown as GateInput);
  assert.equal(open, 0, "no sandbox stays open"); assert.ok(most <= 1, "never two at once");
  return { ...r, detail: r.detail ?? "", ran, tests: ran.find((x) => x.command === "node --test"), read: (name: string) => readFileSync(home.at(r.evidence!.find((e) => e.name === name)!.path), "utf8"), said: (r.remarks ?? []).map((x) => `${x.title}: ${x.text}`).join("\n") };
}

test("a good map passes, and its tests run without a network and without a key", async () => {
  const r = await tried(); assert.equal(r.pass, true, r.detail); assert.match(r.said, /web: the tests today: 3 tests pass and none fails/); assert.match(r.said, /Not tried: The words for start of web/);
  const install = r.ran.find((x) => x.command === "npm ci")!; assert.deepEqual([install.hosts, install.gateway, install.files], [["registry.test"], null, ["/work/web/package.json", "/work/web/package-lock.json"]], "the way to the registry sees no code");
  assert.deepEqual([r.tests!.hosts, r.tests!.gateway, r.tests!.env], [[], null, { PAGE_SIZE: "20", MAIL_KEY: "test-key" }], "also not the hosts of the factory"); assert.match(r.read("quotes.txt"), /found {6}web: MAIL_KEY/); assert.match(r.read("tests-web.txt"), /command node --test\nexit    0/);
});
test("a wrong quote, a missing file and a link are found", async () => {
  const r = await tried({ map: (m) => { m.components[0].quote = "Notes are for everybody"; } }); assert.equal(r.pass, false); assert.match(r.detail, /web: what it is: \/work\/app\/README\.md does not say "Notes are for everybody"/); assert.match(r.read("quotes.txt"), /not found  web: what it is/); assert.match(r.said, /3 tests pass/, "the rest is still looked at");
  assert.match((await tried({ map: (m) => { m.components[0].file = "/work/app/NONE.md"; } })).detail, /there is no file \/work\/app\/NONE\.md/); assert.match((await tried({ map: (m) => { m.components[0].file = "/work/app/link.mjs"; m.components[0].quote = "/etc/passwd"; } })).detail, /cannot be read as text/);
  assert.match((await tried({ map: (m) => { m.left_out[0].path = "/work/app/site"; } })).detail, /left_out: there is no \/work\/app\/site/); assert.match((await tried({ map: (m) => { m.components[0].path = "apps/web"; } })).detail, /there is no folder apps\/web/);
});
test("a forgotten manifest and a forgotten setting are found", async () => {
  const r = await tried({ code: { "tools/go.mod": "module x\n", "deploy/docker-compose.prod.yml": "x: 1\n", "src/more.py": "import os\nos.environ['EXTRA_URL']\n", "notes.md": "process.env.ONLY_WORDS\n" } }); assert.equal(r.pass, false);
  assert.match(r.detail, /deploy\/docker-compose\.prod\.yml, tools\/go\.mod are in no component/); assert.match(r.detail, /web: the code reads EXTRA_URL \(src\/more\.py\)/); assert.ok(!/ONLY_WORDS|DOCS_ONLY|LATER/.test(r.detail), r.detail);
});
test("tests that fail are the state of today, and a command that proves nothing is never a pass", async () => {
  const fail = await tried({ says: () => ({ code: 1, output: "not ok 1 - old one\n# tests 3\n# pass 2\n# fail 1" }) }); assert.equal(fail.pass, true, fail.detail); assert.match(fail.said, /2 tests pass and 1 fails: old one/);
  for (const [code, output, why] of [[127, "sh: pytest: not found", /is not a command that can run there/], [0, "ok", /did not say how many tests ran/], [0, "# tests 0\n# pass 0\n# fail 0", /did not run a single test/], [5, "no tests ran in 0.01s", /did not say how many|single test/], [2, "ERROR x.py\n1 error in 0.1s", /did not run a single test/], [1, "# tests 2\n# pass 0\n# fail 2", /not one passed/], [124, "# tests 1\n# pass 1", /did not finish/]] as const) {
    const r = await tried({ says: () => ({ code, output }) }); assert.equal(r.pass, false, output); assert.match(r.detail, /web: could not check the tests/); assert.match(r.detail, why);
  }
  const install = await tried({ install: { code: 1, output: "no such version" } }); assert.equal(install.pass, false); assert.match(install.detail, /packages cannot be installed.*\n?.*no such version/s); assert.equal(install.tests, undefined);
  await assert.rejects(tried({ install: { code: 1, output: "connection timed out" } }), /the package registry does not answer/);
  const setup = await tried({ map: (m) => { m.components[0].commands.setup = { run: "make ready", file: "/work/app/package.json", quote: '"scripts"' }; }, says: (x) => (x === "make ready" ? { code: 2, output: "no rule" } : { code: 0, output: "" }) }); assert.match(setup.detail, /the setup command failed with code 2/); assert.equal(setup.tests, undefined);
  const none = await tried({ map: (m) => { delete m.components[0].commands.test; m.unknown.push({ component: "web", about: "test", why: "There are none." }); } }); assert.equal(none.pass, true, none.detail); assert.match(none.said, /no command for tests, so nothing was run/);
});
test("a map with a wrong form is not tried at all", async () => {
  const r = await tried({ map: (m) => { m.components[0].start.port = 1; } }); assert.deepEqual([r.pass, r.skipped, r.ran.length], [false, true, 0]);
});

test("a map that the factory could not try does not go back to the surveyor", db, async () => {
  const l = await lab({ faultMs: 0, script: { breakdowns: [{ at: "map-tried/", times: 2, how: "unpaid" }] } });
  try {
    await l.start("onboard", "old", "", (d) => { d.products.old = OLD; }); l.boot(); const s = await l.drive(() => null, { until: (x) => x.state === "waiting" }); assert.equal(s.waiting[0]!.why, "approval");
    assert.deepEqual(l.calls().map((c) => c.input.feedback), [null]); const waits = (await l.store.events("run")).filter((e) => e.type === "gate.waiting"); assert.deepEqual(waits.map((e) => e.data.fault), [true, true]);
  } finally { await l.close(); }
});
test("from the survey to the product file: only the approved map counts, and the page shows it", db, async () => {
  const l = await lab(), root = factory(), file = path.join(root, "products/old.yaml"), before = readFileSync(file, "utf8");
  const cli = (...args: string[]) => spawnSync(process.execPath, [path.join(import.meta.dirname, "../src/cli.ts"), ...args, "--root", root], { encoding: "utf8", env: { ...process.env, DATABASE_URL: l.url, FACTORY_HOME: path.join(l.dir, "home") } });
  const home = new Home(path.join(l.dir, "home")), server = web({ store: l.store, home, key: "k", by: "test", hosts: ["127.0.0.1"] });
  try {
    await l.start("onboard", "old", "", (d) => { d.products.old = OLD; }); l.boot();
    const s = await l.drive(() => null, { until: (x) => x.state === "waiting" }), w = s.waiting[0]!; assert.deepEqual(w.allowed, ["approve", "changes", "stop"]);
    assert.match(cli("show", "run").stdout, /Secrets, only their names:\n\s+MAIL_KEY/); assert.match(cli("product", "run").stderr, /Nobody has approved the map/); assert.match(cli("product", "nope").stderr, /There is no run/);
    const gates = (await l.store.events("run")).find((e) => e.type === "gates.finished")!.data.results as any[]; assert.deepEqual(gates.map((g) => [g.id, g.outcome]), [["map-valid", "pass"], ["map-tried", "pass"]]);
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok)); const at = `http://127.0.0.1:${(server.address() as { port: number }).port}`, cookie = (await fetch(`${at}/?key=k`, { redirect: "manual" })).headers.get("set-cookie")!.split(";")[0]!, get = async (p: string) => (await fetch(at + p, { headers: { cookie } })).json();
    const run = (await get("/data/runs/run")) as Run; assert.equal(run.question!.kind, "map"); assert.equal(run.map!.parts[0]!.id, "web"); assert.deepEqual(run.map!.unknown[0], { name: "web, deploys", text: "No workflow runs on a deployment." }); assert.equal(run.document, undefined);
    // The page offers, and the server takes, only what this product can do.
    const d = structuredClone(loadDefinition(root)); await l.store.publish(d.version, d.definition); const live = (await get("/data")) as Live, ways = (p: string) => live.starts.filter((x) => x.product === p).map((x) => x.target.split(" ")[2]);
    assert.deepEqual(ways("old"), ["onboard"]); assert.ok(ways("notes").includes("fix") && !ways("notes").includes("onboard"));
    const no = await fetch(`${at}/runs`, { method: "POST", headers: { cookie, origin: at, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ request: "Change it", target: `${d.version} old fix` }) }); assert.equal(no.status, 400); assert.match(await no.text(), /Nobody has mapped/);
    await l.drive((x) => (x.topic === w.topic ? { decision: "approve" } : null)); assert.deepEqual(l.world(), [], "nothing outside has changed");
    // This factory has no check of packages yet, so the file alone is not enough, and the command says what is missing.
    const shown = cli("product", "run"); assert.equal(shown.status, 1); assert.match(shown.stderr, /does not accept the file yet.*needs the gate \{ id: packages/s);
    packagesGate(root);
    assert.match(shown.stdout, /^# Made from a map that a person approved \(run run, version /); assert.equal(readProductFile("old", shown.stdout).components.web!.repository, "owner/notes"); assert.equal(readFileSync(file, "utf8"), before, "without --write nothing changes");
    writeFileSync(file, stringify({ ...SURVEY, requests: { github: ["owner/notes"], sorter: "sorter" } })); const late = cli("product", "run", "--write"); assert.equal(late.status, 2); assert.match(late.stderr, /The survey or the requests in .* changed since this run started/, "requests that a person added later are not lost"); writeFileSync(file, before);
    const wrote = cli("product", "run", "--write"); assert.match(wrote.stdout, /Read it, then commit it/, wrote.stderr); assert.equal(readFileSync(file, "utf8"), shown.stdout); assert.equal(wrote.status, 0, wrote.stderr); assert.equal(loadDefinition(root).definition.products.old!.survey, undefined);
    const again = cli("product", "run", "--write"); assert.equal(again.status, 2); assert.match(again.stderr, /has no survey any more, so it is not replaced/);
  } finally { server.closeAllConnections(); server.close(); await l.close(); }
});
test("a map with a wrong form goes back to the agent, and a person cannot approve it", db, async () => {
  const bad = structuredClone(MAPPED) as any; bad.components[0].packages.lock = "none.lock"; const l = await lab({ script: { map: bad } });
  try {
    await l.start("onboard", "old", "", (d) => { d.products.old = OLD; }); l.boot(); const s = await l.drive(() => null, { until: (x) => x.state === "waiting" });
    assert.ok(!s.waiting[0]!.allowed.includes("approve"), "the form is no matter of taste"); const calls = l.calls(); assert.equal(calls.length, 2, "the same answer again, then a person"); assert.match(calls[1]!.input.feedback, /must hold the lock file/); assert.ok(calls[1]!.input.previous);
  } finally { await l.close(); }
});
