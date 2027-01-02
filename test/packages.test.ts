import "./tidy.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { readPlan } from "../src/engine/checks.ts";
import { loadDefinition } from "../src/engine/definition.ts";
import { isRisky } from "../src/engine/system.ts";
import type { AgentInput, Artifact, Component, GateInput, PackageRule, Product, Stage } from "../src/engine/types.ts";
import { ranNothing } from "../src/runner/checks.ts";
import { Repos } from "../src/runner/git.ts";
import { Home } from "../src/runner/home.ts";
import { difference, installed, packagesCheck, withPackages } from "../src/runner/packages.ts";
import { place } from "../src/runner/runner.ts";
import type { Box, Sandboxes } from "../src/runner/sandbox.ts";
import { writePrompt } from "../src/runner/prompt.ts";
import { sourceCheck } from "../src/runner/sources.ts";
import { runOf } from "../src/web/live.ts";
import { viewOf } from "../src/web/view.ts";
import { LocalSandboxes } from "./local-box.ts";

const RULE: PackageRule = { hosts: ["registry.test"], files: ["list.toml", "app.lock"], lock: "app.lock", add: "add {names}", install: "install", folder: "/opt/x" };
const component = (repository: string, packages?: PackageRule): Component => ({ kind: "web", repository, path: ".", provides: [], uses: [], image: "", ci: "none", reruns: 1, commands: {}, env: {}, ...(packages ? { packages } : {}) });
const product = (c: Component): Product => ({ id: "p", title: "", origin: "new", merge: { by: "factory", method: "squash" }, components: { app: c } });
const plan = (packages: unknown): Artifact => ({ type: "plan", hash: "", body: { phases: [{ name: "All", changes: [{ component: "app", task: "t", packages: packages as never }] }] } });

test("a plan names packages from the registry, and nothing that brings code from elsewhere", () => {
  const p = product(component("r", RULE)), read = (name: unknown, why: unknown = "needed") => readPlan(p, plan([{ name, why }])).problems;
  for (const good of ["openpyxl", "psycopg[binary]", "django>=6.1,<7", "zod@3.22.0", "@types/node", "@scope/x@^1.2.0", "ruamel.yaml", "a==1.*"]) assert.deepEqual(read(good), [], good);
  for (const bad of ["--index-url=http://x", "-r", "git+https://x/y", "https://x/y.tgz", "../here", "./here", "owner/repo", "x@npm:y", "x @ file:///y", "a; rm -rf /", "$(id)", "`id`", "a b", "a\nb", "x@github:y/z", "", null, 5]) assert.match(read(bad).join(), /is not the name of a package/, String(bad));
  assert.match(read("x", " ").join(), /say why/); assert.match(readPlan(p, plan("x")).problems.join(), /must be a list/);
  assert.match(readPlan(product(component("r")), plan([{ name: "x", why: "y" }])).problems.join(), /cannot get new packages/);
  assert.equal(isRisky(readPlan(p, plan([{ name: "x", why: "y" }])).phases), true); assert.equal(isRisky(readPlan(p, plan([])).phases), false);
});
test("the difference between two lock files is told in words", () => {
  const uv = (...x: [string, string][]) => `version = 1\n${x.map(([n, v]) => `\n[[package]]\nname = "${n}"\nversion = "${v}"\ndependencies = [\n    { name = "other" },\n]\n`).join("")}`;
  assert.deepEqual(difference("uv.lock", uv(["a", "1"], ["b", "1"], ["c", "1"]), uv(["a", "1"], ["b", "2"], ["d", "4"])), ["adds d 4", "changes b from 1 to 2", "removes c 1"]);
  const npm = (x: Record<string, string>) => JSON.stringify({ packages: { "": { version: "9" }, ...Object.fromEntries(Object.entries(x).map(([n, version]) => [`node_modules/${n}`, { version }])) } });
  assert.deepEqual(difference("package-lock.json", npm({ a: "1" }), npm({ a: "1", "@s/b": "2", "a/node_modules/c": "3" })), ["adds @s/b 2", "adds c 3"]);
  assert.equal(difference("yarn.lock", "", "x"), null);
});
test("a test command that found no test is noticed", () => {
  for (const x of ["ℹ tests 0\nℹ pass 0", "# tests 0\n# pass 0", "collected 0 items", "Ran 0 tests in 0.0s\n\nOK", "running 0 tests\n\ntest result: ok. 0 passed", "?   \tx/y\t[no test files]", "  0 passing (1ms)", "No tests found, exiting with code 0"]) assert.equal(ranNothing(x), true, x);
  for (const x of ["ℹ tests 3\nℹ pass 3", "1384 passed in 90s", "running 0 tests\nrunning 4 tests", "?   \tx/y\t[no test files]\nok  \tx/z\t0.01s", "all good", "# tests 0\n# tests 2"]) assert.equal(ranNothing(x), false, x);
  // A workspace puts the package before each line. One test somewhere is enough there too.
  for (const x of ["\u001b[36m@shop/db:test: \u001b[0m\u001b[34mℹ tests 0\u001b[39m", "packages/db test: No test files found, exiting with code 0", "web:test: running 0 tests\nweb:test: \n@shop/ui:test: # tests 0"]) assert.equal(ranNothing(x), true, x);
  for (const x of ["@shop/db:test: # tests 0\n@shop/ui:test: # tests 2", "packages/db test: No test files found, exiting with code 0\npackages/ui test:       Tests  3 passed (3)"]) assert.equal(ranNothing(x), false, x);
});

const sh = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" });
/** A registry of words: "add x" writes x into both files, and "install" wants both to say the same. */
class Shop implements Sandboxes {
  opened: { hosts: string[]; files: string[] }[] = [];
  open = 0; most = 0;
  async find() { return null; }
  async sweep() {}
  async create(_: string, o: { hosts: string[] }): Promise<Box> {
    const files: Record<string, string> = {}, own = { hosts: o.hosts, files: [] as string[] }, at = "/work/app/"; this.opened.push(own); this.most = Math.max(this.most, ++this.open);
    const names = (t = "") => t.split("\n").filter(Boolean).sort().join();
    return {
      id: "x", start: async () => {}, close: async () => { this.open--; }, read: async (f) => files[f] ?? null, bytes: async () => null, address: async () => "",
      write: async (x) => { for (const [k, v] of Object.entries(x)) { files[k] = String(v); own.files.push(k); } },
      run: async (command) => {
        const what = command.replace(/^cd '[^']+' && /, "");
        if (what.startsWith("add ")) { if (what.includes("nowhere")) return { code: 1, output: "not found in the registry" }; if (what.includes("busy")) return { code: 1, output: "connection timed out" }; for (const [, n] of what.matchAll(/'([^']+)'/g)) for (const f of ["list.toml", "app.lock"]) files[at + f] = `${files[at + f] ?? ""}${n}\n`; }
        if (what === "install" && names(files[`${at}list.toml`]) !== names(files[`${at}app.lock`])) return { code: 1, output: "the lock file needs to be updated" };
        return { code: 0, output: "" };
      },
    };
  }
}
function world() {
  const dir = mkdtempSync(path.join(tmpdir(), "factory-packages-")), repo = path.join(dir, "repo"); mkdirSync(repo);
  const put = (files: Record<string, string>, message: string) => { for (const [f, t] of Object.entries(files)) writeFileSync(path.join(repo, f), t); sh(repo, "add", "-A"); sh(repo, "commit", "-qm", message); return sh(repo, "rev-parse", "HEAD").trim(); };
  sh(repo, "init", "-q", "-b", "main"); const base = put({ "list.toml": "old\n", "app.lock": "old\n", "code.txt": "one\n", "package.json": '{"scripts":{}}\n' }, "first");
  const home = new Home(path.join(dir, "home")); home.prepare(); writeFileSync(home.at("vault.kind"), "file");
  const repos = new Repos(home, dir), shop = new Shop(), parts = { home, repos, sandboxes: shop, gateway: null as never, gatewayHost: async () => "" }, c = component("./repo", RULE);
  const gate = (patch: string, packages: string[], o: { c?: Component; plan?: string[]; base?: string } = {}) => packagesCheck(parts)({ key: "run/build@1#1/app/1/packages", stage: { output: "change" } as Stage, component: "app", product: product(o.c ?? c), artifact: { type: "change", hash: "", body: { base: o.base ?? base, patch, ...(packages.length ? { packages } : {}) } }, earlier: { plan: plan((o.plan ?? packages).map((name) => ({ name, why: "w" }))) } } as unknown as GateInput);
  return { dir, repo, put, base, repos, shop, parts, c, gate };
}

test("only what was approved gets into the lists of packages", async () => {
  const w = world(), start = await withPackages(w.parts, "run", "app", w.c, w.base, ["new"], null), edit = (files: Record<string, string | null>, from: string | null = start.patch) => w.repos.replace(w.c, w.base, from, files);
  assert.match(start.patch!, /\+new/); assert.deepEqual(w.shop.opened[0]!.hosts, ["registry.test"]);
  assert.deepEqual(new Set(w.shop.opened.flatMap((o) => o.files)), new Set(["/work/app/list.toml", "/work/app/app.lock"]), "the sandbox with a network gets the lists and no code");
  const good = await w.gate(await edit({ "code.txt": "two\n" }), ["new"]); assert.equal(good.pass, true, good.detail); assert.match(good.remarks![0]!.title, /Brings new packages: new/);
  assert.match((await w.gate(await edit({ "app.lock": "old\nnew\nevil\n" }), ["new"])).detail!, /app\.lock is not what the factory made for new/);
  assert.match((await w.gate(await edit({ "list.toml": "old\nnew\nevil\n" }), ["new"])).detail!, /Only the packages of the approved plan/);
  assert.match((await w.gate(await edit({ "app.lock": "old\nevil\n", "list.toml": "old\nevil\n" }, null), [])).detail!, /which has no approved package/);
  assert.match((await w.gate(start.patch!, ["new"], { plan: ["other"] })).detail!, /new is not in the approved plan/);
  assert.match((await w.gate(await edit({ "code.txt": "two\n" }, null), ["new"])).detail!, /is not what the factory made/, "an approved package that got lost is noticed too");
  assert.equal((await w.gate(await edit({ "code.txt": "two\n" }, null), [])).pass, true);
  // Other places where packages can be listed.
  assert.match((await w.gate(await edit({ "requirements.txt": "evil\n" }, null), [])).detail!, /changes requirements\.txt, where packages are listed/);
  assert.match((await w.gate(await edit({ "package.json": '{"scripts":{},"dependencies":{"evil":"1"}}\n' }, null), [])).detail!, /changes package\.json/);
  assert.equal((await w.gate(await edit({ "package.json": '{"scripts":{"a":"b"}}\n' }, null), [])).pass, true, "a script is not a package");
  assert.match((await w.gate(await edit({ "Cargo.lock": "x\n" }, null), [], { c: component("./repo") })).detail!, /changes Cargo\.lock/, "also where no package can be added");
  assert.equal(w.shop.most, 1, "never two sandboxes at once"); assert.equal(w.shop.open, 0);
});
test("a repair starts with a right lock file, and a newer main branch keeps both sides' packages", async () => {
  const w = world(), first = (await withPackages(w.parts, "run", "app", w.c, w.base, ["new"], null)).patch!;
  const broken = await w.repos.replace(w.c, w.base, first, { "app.lock": "nonsense\n", "code.txt": "two\n" });
  const again = await withPackages(w.parts, "run", "app", w.c, w.base, ["new"], { patch: broken, conflicts: [] });
  assert.equal((await w.repos.read(w.c, w.base, again.patch, ["app.lock"]))["app.lock"], "old\nnew\n"); assert.equal((await w.repos.read(w.c, w.base, again.patch, ["code.txt"]))["code.txt"], "two\n");
  const head = w.put({ "list.toml": "old\ntheirs\n", "app.lock": "old\ntheirs\n" }, "theirs"), moved = await w.repos.move(w.c, w.base, again.patch!, head); assert.deepEqual(moved.conflicts.sort(), ["app.lock", "list.toml"]);
  const next = await withPackages(w.parts, "run", "app", w.c, head, ["new"], moved), files = await w.repos.read(w.c, head, next.patch, ["app.lock", "list.toml", "code.txt"]);
  assert.deepEqual(files, { "app.lock": "old\ntheirs\nnew\n", "list.toml": "old\ntheirs\nnew\n", "code.txt": "two\n" }); assert.deepEqual(next.conflicts, []); assert.match(next.note, /main branch changed list\.toml too/);
  assert.equal((await w.gate(next.patch!, ["new"], { base: head })).pass, true);
});
test("the plan is checked against the registry before a person reads it, and versions are chosen once", async () => {
  const w = world(), look = (...names: string[]) => packagesCheck(w.parts)({ key: "run/plan#1/1/packages", stage: { output: "plan" } as Stage, product: product(w.c), artifact: plan(names.map((name) => ({ name, why: "w" }))) } as unknown as GateInput);
  assert.equal((await look()).skipped, true); assert.equal((await look("--bad")).skipped, true); assert.equal(w.shop.opened.length, 0);
  assert.match((await look("nowhere")).detail!, /cannot add nowhere: not found/); await assert.rejects(look("busy"), /registry does not answer/);
  const before = w.shop.opened.length; assert.equal((await look("new")).pass, true); assert.equal((await look("new")).pass, true); await withPackages(w.parts, "run", "app", w.c, w.base, ["new"], null);
  assert.equal(w.shop.opened.length, before + 1);
});
test("the planner is told that the factory writes the lists of packages itself", () => {
  const input = { output: "plan", stage: "plan", product: product(component("r", RULE)), component: null, phase: null, feature: {}, earlier: {}, previous: null, feedback: null, context: { notes: [] }, settings: { text: "" }, allow_hosts: [] } as unknown as AgentInput;
  assert.match(writePrompt(input), /must not ask for changes to those files/);
});
test("a product that can get packages needs the check and an approved plan", () => {
  const root = path.resolve(import.meta.dirname, "../linkding"), broken = (file: string, from: string | RegExp, to: string, message: RegExp) => {
    const dir = mkdtempSync(path.join(tmpdir(), "factory-")); cpSync(root, dir, { recursive: true }); const f = path.join(dir, file), text = readFileSync(f, "utf8"); assert.notEqual(text.replace(from, to), text); writeFileSync(f, text.replace(from, to)); assert.throws(() => loadDefinition(dir), message);
  };
  loadDefinition(root);
  broken("stages/build.yaml", "  - { id: packages, check: packages, level: block }\n", "", /stages\/build\.yaml: needs the gate/); broken("stages/build.yaml", "check: packages, level: block", "check: packages, level: warn", /needs the gate/);
  broken("stages/plan.yaml", "approval: always", "approval: never", /a person must approve the plan/); broken("products/linkding.yaml", " {names}", "", /say with \{names\}/);
  broken("products/linkding.yaml", "lock: uv.lock", "lock: other.lock", /must hold the lock file/); broken("products/linkding.yaml", "[pyproject.toml, uv.lock]", "[../pyproject.toml, uv.lock]", /is not a path/);
});
test("a knowledge note counts only while its source still says so", async () => {
  const w = world(), check = sourceCheck(w.repos, 0), p = product(w.c);
  assert.equal(await check(p, { path: "code.txt" }), true); assert.equal(await check(p, { path: "./code.txt", contains: "one" }), true); assert.equal(await check(p, { path: "gone.txt" }), false);
  w.put({ "code.txt": "changed\n" }, "second"); assert.equal(await check(p, { path: "code.txt", contains: "one" }), false);
  assert.equal(await check(product(component("./no-such-repository")), { path: "code.txt" }), false, "could not check is a no");
});
test("the page shows the new packages of a plan, and what they bring along, next to the approve button", () => {
  const { definition: d } = loadDefinition(path.resolve(import.meta.dirname, "../linkding")), artifact = { ...plan([{ name: "openpyxl", why: "Writes <b>Excel</b>" }]), hash: "h" }, at = new Date();
  const event = (key: string, type: string, data: object) => ({ run: "r", key, type, data, at }) as never;
  const row = { id: "r", definition: "", pipeline: "change", product: "linkding", feature: "" } as never, events = [
    event("plan#1/1:agent", "agent.finished", { stage: "plan", cost_usd: 0, evidence: [], artifact }),
    event("plan#1/1:gates", "gates.finished", { stage: "plan", artifact: "h", results: [{ id: "packages", level: "block", outcome: "pass", detail: "", components: [], evidence: [], remarks: [{ title: "New packages in app: openpyxl", text: "uv.lock adds et-xmlfile 2.0.0." }] }] }),
    event("plan#1/approval:waiting", "waiting", { topic: "plan#1/approval", workflow: "r", why: "approval", reason: "", artifact: "h", allowed: ["approve", "changes", "stop"] }),
  ], r = runOf({ row, d, events, v: viewOf(row, d, events) }, false);
  assert.equal(r.question!.kind, "plan"); assert.ok(r.question!.answers!.includes("approve")); assert.deepEqual(r.plan!.flatMap((p) => p.packages!.map((x) => [x.name, x.why])), [["openpyxl", "Writes <b>Excel</b>"]]);
  assert.deepEqual(r.remarks!.map((x) => x.text), ["uv.lock adds et-xmlfile 2.0.0."]);
});

test("the packages of a workspace lie in many folders, and the lists stay as the product has them", async () => {
  // Real commands in folders of this machine. What an installer does is written down here, because tests have no registry.
  const dir = mkdtempSync(path.join(tmpdir(), "factory-many-")), repo = path.join(dir, "repo"), lists = ["package.json", "app.lock", "apps/web/package.json", "packages/db/package.json"];
  const code: Record<string, string> = { "package.json": "{}\n", "app.lock": "1\n", "apps/web/package.json": '{ "name": "web" }\n', "packages/db/package.json": '{ "name": "db" }\n', "packages/db/index.js": "db\n", ".gitignore": "node_modules\n" };
  for (const [f, t] of Object.entries(code)) { mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); writeFileSync(path.join(repo, f), t); }
  sh(repo, "init", "-q", "-b", "main"); sh(repo, "add", "-A"); sh(repo, "commit", "-qm", "x"); const commit = sh(repo, "rev-parse", "HEAD").trim();
  const install = `test ! -e packages/db/index.js && mkdir -p node_modules/.store/x/bin apps/web/node_modules/@shop packages/db/node_modules && echo x > "node_modules/.store/x/a file.js" && printf '#!/bin/sh\\necho runs\\n' > node_modules/.store/x/bin/x && chmod +x node_modules/.store/x/bin/x && ln -s ../../../../packages/db apps/web/node_modules/@shop/db && ln -s ../../../node_modules/.store/x packages/db/node_modules/x && echo changed > app.lock && rm apps/web/package.json && echo changed > packages/db/package.json`;
  const c: Component = component("./repo", { hosts: ["registry.test"], files: lists, lock: "app.lock", add: "add {names}", install, folder: "." });
  // Its own place for what the factory puts into /tmp, because other tests run on this machine too.
  const local = new LocalSandboxes(path.join(dir, "boxes")), own = (t: string) => t.replaceAll("/tmp/", "/task/tmp-"), boxes: Sandboxes = { find: (l) => local.find(l), sweep: async () => {}, create: async (l) => { const b = await local.create(l); return { ...b, run: (x, o) => b.run(own(x), o), read: (f) => b.read(own(f)), bytes: (f) => b.bytes(own(f)) }; } };
  const home = new Home(path.join(dir, "home")); home.prepare(); const p = { home, repos: new Repos(home, dir), sandboxes: boxes, gateway: null as never, gatewayHost: async () => "" };
  const made = (await installed(p, "app", c, commit, null))!; assert.deepEqual(made.removed, [], "a list that the installer took away is not taken away from the product");
  const box = await boxes.create("code", { image: "", seconds: 60, gateway: null, hosts: [] }); await place(box, p.repos, "app", c, commit, null, made);
  const look = async (command: string) => { const r = await box.run(`cd /work/app && ${command}`); assert.equal(r.code, 0, r.output); return r.output; };
  assert.equal(await look(`cat ${lists.join(" ")}`), lists.map((f) => code[f]).join("")); assert.equal(await look("git status --porcelain"), "", "nothing of it would get into a change");
  assert.equal(await look('cat apps/web/node_modules/@shop/db/index.js "packages/db/node_modules/x/a file.js"; packages/db/node_modules/x/bin/x; readlink apps/web/node_modules/@shop/db'), "db\nx\nruns\n../../../../packages/db\n");
  await box.close();
});
