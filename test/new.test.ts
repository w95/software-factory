// "factory new" and the starters: what is written, what is refused, and whether the first code really runs.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { parse, parseAllDocuments } from "yaml";
import { loadDefinition } from "../src/engine/definition.ts";
import { newProduct, type Wanted } from "../src/new.ts";
import { sandboxEnv } from "../src/runner/checks.ts";
import { freePort, startIn } from "./github/local.ts";

const top = path.resolve(import.meta.dirname, ".."), example = path.join(top, "examples/new-product");
const listed = (dir: string) => (readdirSync(dir, { recursive: true }) as string[]).sort();
const textsIn = (dir: string) => Object.fromEntries(listed(dir).filter((f) => statSync(path.join(dir, f)).isFile()).map((f) => [f, readFileSync(path.join(dir, f), "utf8")]));
/** A factory folder with the path "bootstrap" and no product, and a place for the code. */
function place(from = example) {
  const dir = mkdtempSync(path.join(tmpdir(), "new-")), root = path.join(dir, "factory"), into = path.join(dir, "code"); cpSync(from, root, { recursive: true }); if (from === example) rmSync(path.join(root, "products/hello.yaml"));
  const make = (o: Partial<Wanted> = {}) => newProduct({ root, into, id: "notes", title: "Notes", repository: "Acme/team_notes", ...o });
  return { dir, root, into, make, product: (id = "notes") => path.join(root, `products/${id}.yaml`), close: () => rmSync(dir, { recursive: true, force: true }) };
}
const within = (fn: (p: ReturnType<typeof place>) => unknown, from?: string) => async () => { const p = place(from); try { await fn(p); } finally { p.close(); } };

test("the command writes a product that the factory accepts, and says what a person does next", within((p) => {
  const r = spawnSync(process.execPath, [path.join(top, "src/cli.ts"), "new", "notes", "--title", "Notes", "--repository", "Acme/team_notes", "--root", p.root, "--into", p.into], { encoding: "utf8", env: { PATH: process.env.PATH! } }); assert.equal(r.status, 0, r.stderr);
  for (const said of [/Nothing was sent anywhere/, /1\. Read/, /Make the repository Acme\/team_notes/, /git push https:\/\/github\.com\/Acme\/team_notes\.git main/, /GitHub app work on Acme\/team_notes/, /deploy\/README\.md/, /The vault: this product needs no value yet/, /factory start bootstrap --root \S+ --product notes/]) assert.match(r.stdout, said);
  assert.doesNotMatch(r.stdout, /has no path "bootstrap"/);
  const { definition: d } = loadDefinition(p.root), c = d.products.notes!.components.app!; assert.deepEqual([d.products.notes!.title, d.products.notes!.origin, c.repository, c.live!.url, c.live!.tests, c.live!.data], ["Notes", "new", "Acme/team_notes", "http://notes.notes-live.svc.cluster.local:9090", "hidden", ["migrations/**"]]);
  assert.ok(!d.products.notes!.research && !d.products.notes!.requests, "nobody asked for them here");
  const all: Record<string, string> = { ...textsIn(p.into), product: readFileSync(p.product(), "utf8") }; for (const [f, text] of Object.entries(all)) assert.doesNotMatch(text, /__[A-Z]+__/, f);
  assert.match(all[".github/workflows/deploy.yaml"]!, /IMAGE: ghcr\.io\/acme\/team_notes\n/, "an image has a name in small letters"); assert.equal(JSON.parse(all["package.json"]!).name, "notes");
  assert.equal(statSync(path.join(p.into, "deploy/server-deploy")).mode & 0o777, 0o755); assert.equal(statSync(path.join(p.into, "package.json")).mode & 0o777, 0o644); assert.deepEqual(readdirSync(p.dir).sort(), ["code", "factory"]);
  const no = spawnSync(process.execPath, [path.join(top, "src/cli.ts"), "new", "notes", "--title", "Notes", "--repository", "a/b"], { encoding: "utf8" }); assert.equal(no.status, 2); assert.match(no.stderr, /needs --root/);
}));
test("names that could mean something else somewhere are refused, and nothing is written", within((p) => {
  const before = listed(p.dir), no = (o: Partial<Wanted>, why: RegExp) => { assert.throws(() => p.make(o), why, JSON.stringify(o)); assert.deepEqual(listed(p.dir), before); };
  for (const id of ["", "Notes", "1st", "my_notes", "../x", "a--b", "-a", "a-", "a b", "a\n", "true", "no", "null", "a".repeat(26), "a;id", "$(id)"]) no({ id }, /cannot be the id/);
  for (const repository of ["", "notes", "a/b/c", "/b", "a/", "a/..", "a/.", "a/b.git", "a b/c", "a/b c", "-a/b", "a-/b", "a--b/c", "a/-b", "a/b..c", "a/.github", "a/b;id", "a/$(id)", "a/b\n", "https://github.com/a/b", "a/b\"", "a_b/c", `a/${"b".repeat(101)}`]) no({ repository }, /is not a name like owner\/repository/);
  for (const title of ["", " ", " a", "a ", "a\nb", "a\rb", "a\u2028b", "a\u0085b", "a\0b", "a\tb", "a\u001b[31m", "\ud800", "a".repeat(101)]) no({ title }, /--title must be one line/);
  for (const starter of ["", "web", "../examples", "."]) no({ starter }, /There is no starter/);
}));
test("a title is only ever a title, whatever it says", within((p) => {
  p.make({ id: "plain", into: path.join(p.dir, "plain") }); const usual = textsIn(path.join(p.dir, "plain"));
  const titles = [`"; rm -rf / #`, `'$(touch pwned)'`, "`id`", "${{ secrets.DEPLOY_KEY }}", "</h1><script>alert(1)</script>", "a: b # c", "- x", `{"a": [1]}`, "__ID__ __TITLE__ __OTHER__", "\\", "\\\"", "*not* [a](javascript:x) ![b](c)", "$& $1 $' $`", "&lt; <!-- -->", "%{x} !!js/function *a &b", "Zoë's 日本 👩‍💻"];
  titles.forEach((title, n) => {
    const id = `t${n}`, into = path.join(p.dir, id); p.make({ id, title, into, repository: `acme/r${n}` });
    const d = loadDefinition(p.root).definition.products[id]!, back = JSON.parse(JSON.stringify(d).replaceAll(id, "plain").replaceAll(`acme/r${n}`, "Acme/team_notes")); assert.equal(d.title, title);
    assert.deepEqual({ ...back, title: "Notes" }, JSON.parse(JSON.stringify(loadDefinition(p.root).definition.products.plain)), "the title changes nothing else");
    const made = textsIn(into); for (const [f, text] of Object.entries(made)) if (f !== "README.md") assert.equal(text.replaceAll(`acme/r${n}`, "Acme/team_notes").replaceAll("ghcr.io/Acme", "ghcr.io/acme").replaceAll(id, "plain"), usual[f], `${f} for ${title}`);
    const [first, ...rest] = made["README.md"]!.split("\n"); assert.deepEqual(rest, usual["README.md"]!.split("\n").slice(1)); assert.doesNotMatch(first!, /<|>|(?<!\\)[*`[\]]/); assert.ok(first!.startsWith("# "));
  });
}));
test("it writes only where nothing is, and all of it or nothing", within((p) => {
  const before = () => listed(p.dir), no = (o: Partial<Wanted>, why: RegExp) => { const was = before(); assert.throws(() => p.make(o), why); assert.deepEqual(before(), was); };
  mkdirSync(p.into); writeFileSync(path.join(p.into, "mine"), "x"); no({}, /is not an empty folder/); rmSync(path.join(p.into, "mine"));
  writeFileSync(path.join(p.dir, "file"), "x"); no({ into: path.join(p.dir, "file") }, /is not an empty folder/); no({ into: path.join(p.dir, "no/such") }, /There is no folder/);
  for (const end of ["yaml", "yml"]) { const f = path.join(p.root, `products/notes.${end}`); writeFileSync(f, "mine"); no({}, /exists already/); assert.equal(readFileSync(f, "utf8"), "mine"); rmSync(f); }
  mkdirSync(path.join(p.dir, "repo/.git"), { recursive: true }); no({ into: path.join(p.dir, "repo/code") }, /is inside of .*repo, which is another repository/);
  // The last write fails: somebody put a link there, which no look can see and no write may follow.
  symlinkSync(path.join(p.dir, "elsewhere"), p.product()); no({}, /Nothing was written: EEXIST/); assert.ok(!existsSync(path.join(p.dir, "elsewhere"))); assert.deepEqual(readdirSync(p.into), [], "the empty folder is back"); rmSync(p.product());
  p.make(); const was = textsIn(p.dir); no({}, /exists already/); no({ into: path.join(p.dir, "other") }, /exists already/); no({ id: "other" }, /is not an empty folder/); assert.deepEqual(textsIn(p.dir), was);
}));
test("a factory folder that cannot take the product says what is missing", async () => {
  await within((p) => { const was = listed(p.dir); assert.throws(() => p.make(), /does not accept the product yet, so nothing was written[\s\S]*stages\/plan\.yaml: needs the gate \{ id: packages/); assert.deepEqual(listed(p.dir), was); }, path.join(top, "demo"))();
  await within((p) => { writeFileSync(path.join(p.root, "factory.yaml"), `${readFileSync(path.join(p.root, "factory.yaml"), "utf8")}github: https://github.example.com\n`); assert.throws(() => p.make(), /made for github\.com/); })();
  // linkding's folder looks for problems, so each product says what may be read for that. Its path for a new product is not there.
  await within((p) => { assert.match(p.make(), /has no path "bootstrap" that puts something live/); assert.deepEqual(loadDefinition(p.root).definition.products.notes!.research, { repositories: ["Acme/team_notes"] }); }, path.join(top, "linkding"))();
});
test("the path for the first run is there, ends live, and works in linkding's folder with one more line", () => {
  const { definition: d } = loadDefinition(example); assert.deepEqual(d.pipelines.bootstrap, ["define", "plan", "build", "ship", "after-merge", "live"]); assert.deepEqual(Object.values(d.stages).filter((s) => s.approval === "always").map((s) => s.id).sort(), ["define", "plan", "ship"]);
  const p = place(), l = place(path.join(top, "linkding"));
  try {
    p.make({ id: "hello", title: "Hello", repository: "acme/hello" }); assert.equal(readFileSync(path.join(example, "products/hello.yaml"), "utf8"), readFileSync(p.product("hello"), "utf8"), "the example is what the command writes. Make it again when the starter changes");
    const f = path.join(l.root, "factory.yaml"); writeFileSync(f, readFileSync(f, "utf8").replace("pipelines:\n", "pipelines:\n  bootstrap: [define, plan, build, ship, after-merge, live]\n").replace("ship-fix, after-merge]", "ship-fix, after-merge, live]")); assert.doesNotMatch(l.make(), /has no path/); loadDefinition(l.root);
  } finally { p.close(); l.close(); }
});

test("the first code passes its own test, starts as the product file and the image say, and has no screen", within(async (p) => {
  p.make(); const c = loadDefinition(p.root).definition.products.notes!.components.app!, commit = "0123456789abcdef0123456789abcdef01234567", data = path.join(p.dir, "data/deep");
  const env = { PATH: process.env.PATH!, HOME: p.dir, ...sandboxEnv(c) }; for (const k of ["test", "proof"]) assert.match(execFileSync("sh", ["-c", c.commands[k]!.replace("{file}", "test/app.test.mjs")], { cwd: p.into, env, encoding: "utf8" }), /(?:#|ℹ) pass 1\n/);
  const image = JSON.parse(readFileSync(path.join(p.into, "Dockerfile"), "utf8").match(/^CMD (.+)$/m)![1]!) as string[];
  for (const [command, more, says] of [[["sh", "-c", c.start!.command], {}, "unknown"], [image, { COMMIT: commit, DATA_DIR: data }, commit]] as const) {
    const port = await freePort(), run = await startIn(p.into, [...command], { ...sandboxEnv(c), PORT: String(port), ...more }, c.start!.ready);
    try {
      const v = await fetch(run.url + c.live!.version.path); assert.equal(v.status, 200); assert.equal((await v.json() as any)[c.live!.version.json!], says); assert.equal((await fetch(run.url + "/")).status, 404);
      // A strange address must not stop the program.
      await new Promise<void>((ok, bad) => request({ port, host: "127.0.0.1", path: "//" }, (r) => { assert.equal(r.statusCode, 404); r.resume(); ok(); }).on("error", bad).end()); assert.equal((await fetch(run.url + "/health")).status, 200);
    } finally { const t = Date.now(); await run.stop(); assert.ok(Date.now() - t < 3000, "it stops when it is asked to"); }
  }
  assert.ok(existsSync(data)); const names = readFileSync(path.join(p.into, ".gitignore"), "utf8").split("\n"); for (const f of [c.env.DATA_DIR!.value!, c.packages!.folder]) assert.ok(names.includes(`${f}/`), `${f} is never a part of a change`);
  const from = (f: string) => readFileSync(f, "utf8").match(/node:(\d+)-/)![1]; for (const f of ["Dockerfile", ".github/workflows/ci.yaml"]) assert.equal(from(path.join(p.into, f)), from(path.join(top, "infra/claude-code/Dockerfile")), `${f} uses the Node of the sandbox`);
}));
test("the files that put a new product live fit together, and hold no value and no address of a server", within((p) => {
  p.make(); const read = (f: string) => readFileSync(path.join(p.into, f), "utf8"), all = parseAllDocuments(read("deploy/kubernetes.yaml")).map((d) => { assert.deepEqual(d.errors, []); return d.toJS() as any; }), one = (kind: string) => all.find((x) => x.kind === kind), rule = loadDefinition(p.root).definition.products.notes!.components.app!.live!;
  for (const x of all) assert.equal(x.kind === "Namespace" ? x.metadata.name : x.metadata.namespace, "notes-live"); assert.equal(one("Namespace").metadata.labels["pod-security.kubernetes.io/enforce"], "restricted");
  const spec = one("Deployment").spec, pod = spec.template.spec, [c] = pod.containers; assert.deepEqual([one("Deployment").metadata.name, c.name, c.image, spec.replicas, spec.strategy.type, pod.runtimeClassName, pod.automountServiceAccountToken], ["notes", "app", "ghcr.io/acme/team_notes:COMMIT", 1, "Recreate", "gvisor", false]);
  const image = read("Dockerfile"); assert.match(image, new RegExp(`^USER ${pod.securityContext.runAsUser}:${pod.securityContext.runAsGroup}$`, "m")); assert.deepEqual([pod.securityContext.runAsNonRoot, c.securityContext], [true, { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: { drop: ["ALL"] } }]);
  const folder = image.match(/DATA_DIR=(\S+)/)![1]; assert.ok(c.volumeMounts.some((v: any) => v.mountPath === folder && v.name === "data")); assert.ok(pod.volumes.some((v: any) => v.name === "data" && v.persistentVolumeClaim));
  assert.deepEqual(one("NetworkPolicy").spec.egress, []); assert.deepEqual(one("NetworkPolicy").spec.podSelector, {}); assert.deepEqual(one("NetworkPolicy").spec.policyTypes, ["Ingress", "Egress"]); assert.equal(one("NetworkPolicy").spec.ingress.length, 1);
  assert.deepEqual(one("Role").rules, [{ apiGroups: ["apps"], resources: ["deployments"], resourceNames: ["notes"], verbs: ["get", "list", "watch", "patch"] }]); assert.ok(all.filter((x) => x.kind === "Secret").every((x) => !x.data && !x.stringData)); assert.ok(!all.some((x) => /^Cluster/.test(x.kind)));
  const port = one("Service").spec.ports[0].port; assert.equal(rule.url, `http://${one("Service").metadata.name}.notes-live.svc.cluster.local:${port}`); assert.deepEqual([c.ports[0].containerPort, c.readinessProbe.httpGet, Number(image.match(/PORT=(\d+)/)![1])], [port, { path: rule.ready, port }, port]);
  const flow = parse(read(".github/workflows/deploy.yaml")), same = parse(readFileSync(path.join(top, "linkding/deploy/deploy.yaml"), "utf8")); assert.equal(flow.on, "deployment"); assert.equal(flow.jobs.build.if, `github.event.deployment.environment == '${rule.environment}'`);
  for (const part of [(x: any) => x.permissions, (x: any) => x.concurrency, (x: any) => x.jobs.build.permissions, (x: any) => x.jobs.deploy.permissions, (x: any) => x.jobs.report.permissions, (x: any) => x.jobs.deploy.environment, (x: any) => x.jobs.build.env]) assert.deepEqual(part(flow), part(same), "no more rights than linkding's workflow"); assert.ok(!JSON.stringify(flow.jobs.build).includes("secrets."));
  const ci = parse(read(".github/workflows/ci.yaml")); assert.deepEqual(ci.permissions, { contents: "read" }); assert.ok(Object.values<any>(ci.jobs).every((j) => !j.permissions) && !read(".github/workflows/ci.yaml").includes("secrets."));
  for (const f of ["ci", "deploy"]) for (const [, used] of read(`.github/workflows/${f}.yaml`).matchAll(/uses: (\S+)/g)) assert.match(used!, /@[0-9a-f]{40}$/);
  const fine = ["0.0.0.0", "127.0.0.1", "10.0.0.0", "172.16.0.0", "192.168.0.0", "169.254.0.0", "100.64.0.0", "1.1.1.1", "9.9.9.9"]; assert.deepEqual([...Object.values(textsIn(p.into)).join("\n").matchAll(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g)].map((m) => m[0]).filter((ip) => !fine.includes(ip)), []);
}));
