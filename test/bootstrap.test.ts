// A product from nothing to its first live screen: "factory new", a person's first commit, and the path "bootstrap" with its real files.
// GitHub and the agent are pretend. The product is real: its tests run, and the pretend pipeline starts the merged commit as a program.
import "./tidy.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ADMIN, lab, type Answer } from "./lab.ts";
import { pretendGitHub } from "./github/github.ts";
import { freePort, startIn } from "./github/local.ts";
import { loadDefinition } from "../src/engine/definition.ts";
import type { Status, Waiting } from "../src/engine/status.ts";

const top = path.resolve(import.meta.dirname, ".."), pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
const SCREEN = `  if (path === "/") { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); return res.end("<!doctype html><title>Notes</title><h1>Your notes</h1><p>No note yet"); }\n`;
/** Works wherever it is tried before the merge, and only the live product knows its commit. */
const ONLY_LIVE_BROKEN = `  if (path === "/" && /^[0-9a-f]{40}$/.test(process.env.COMMIT ?? "")) return send(res, 500, { error: "no template" });\n${SCREEN}`;
const wanted = { title: "See your notes", outcome: { goal: "People see their notes", metric: { name: "Visits", source: "a count", baseline: 0, target: 1 }, review_after_days: 7 }, acceptance: [{ id: "AC-1", text: "Somebody who opens the page sees their notes, or that there are none" }], hidden: { scenarios: [{ id: "S-1", title: "Open the page", covers: ["AC-1"], new_from: 1, steps: [{ request: { path: "/" }, expect: { status: 200, body_contains: "No note yet" } }] }] } };

async function world(screen: string) {
  const dir = mkdtempSync(path.join(tmpdir(), "bootstrap-")), root = path.join(dir, "factory"), into = path.join(dir, "code"), port = await freePort(), made: string[] = [];
  cpSync(path.join(top, "examples/new-product"), root, { recursive: true }); rmSync(path.join(root, "products/hello.yaml"));
  execFileSync(process.execPath, [path.join(top, "src/cli.ts"), "new", "notes", "--title", "Team notes", "--repository", "acme/shop", "--root", root, "--into", into]);
  const first = Object.fromEntries((readdirSync(into, { recursive: true }) as string[]).filter((f) => statSync(path.join(into, f)).isFile()).map((f) => [f, readFileSync(path.join(into, f), "utf8")]));
  /** The files of one commit in a new folder. */
  const at = (sha: string) => { const to = mkdtempSync(path.join(dir, "commit-")); execFileSync("tar", ["-x", "-C", to], { input: execFileSync("git", ["archive", sha], { cwd: hub.dir }) }); return to; };
  let live: Awaited<ReturnType<typeof startIn>> | null = null;
  const hub = await pretendGitHub(first, {
    ci: (_, __, sha) => { try { return { ok: true, log: execFileSync("npm", ["test"], { cwd: at(sha), encoding: "utf8", stdio: "pipe", env: { PATH: process.env.PATH!, HOME: dir } }) }; } catch (e) { return { ok: false, log: String((e as any).stdout) }; } },
    // What .github/workflows/deploy.yaml and the server do together: one version at a time, started as the Dockerfile says, with the commit from the build.
    pipeline: (d, report) => { report("in_progress"); void (async () => {
      const code = at(d.sha), command = JSON.parse(readFileSync(path.join(code, "Dockerfile"), "utf8").match(/^CMD (.+)$/m)![1]!) as string[]; made.push(d.sha);
      await live?.stop(); live = await startIn(code, command, { NODE_ENV: "production", HOST: "127.0.0.1", PORT: String(port), DATA_DIR: path.join(dir, "data"), COMMIT: d.sha }, "/health"); report("success");
    })().catch((e) => report("failure", (e as Error).message)); },
  });
  hub.setKey(pair.publicKey.export({ type: "spki", format: "pem" }).toString());
  const app = first["src/app.mjs"]!, mark = "  return send(res, 404"; assert.ok(app.includes(mark));
  const check = `\ntest("the first screen", async (t) => {\n  const server = createServer(handle).listen(0, "127.0.0.1"); await once(server, "listening"); t.after(() => { server.closeAllConnections(); server.close(); });\n  delete process.env.COMMIT;\n  assert.equal((await fetch(\`http://127.0.0.1:\${server.address().port}/\`)).status, 200);\n});\n`;
  const writes = { "src/app.mjs": app.replace(mark, `${screen}${mark}`), "test/app.test.mjs": first["test/app.test.mjs"]! + check };
  const l = await lab({ worker: "github/worker.ts", github: hub.url, phases: [{ name: "First screen", changes: [{ component: "app", task: "Show the notes" }] }], ...{ live: {}, requirements: wanted, writes } });
  const home = path.join(l.dir, "home"); mkdirSync(home); writeFileSync(path.join(home, "github-app.json"), JSON.stringify({ id: 77, slug: "my-factory", key: pair.privateKey.export({ type: "pkcs1", format: "pem" }) })); writeFileSync(path.join(home, "vault.kind"), "file"); writeFileSync(path.join(home, "secrets.env"), "");
  const mine = loadDefinition(root).definition;
  // Only the two addresses are not the ones that were written.
  await l.start("bootstrap", "notes", "first", (d) => { for (const k of Object.keys(d)) delete (d as any)[k]; Object.assign(d, mine, { github: hub.url, features: { first: { id: "first", title: "One screen that shows my notes", product: "notes" } } }); Object.assign(d.products.notes!.components.app!.live!, { url: `http://127.0.0.1:${port}`, minutes: 5 }); });
  l.boot();
  const asked: Waiting[] = [], drive = (answers: Record<string, Answer>, until: (s: Status) => boolean = () => false) => l.drive((w) => { if (!asked.some((x) => x.topic === w.topic)) asked.push(w); return answers[w.why] ?? null; }, { ms: 150_000, until });
  const results = async (stage: string) => (await l.store.events("run")).filter((e) => e.type === "gates.finished" && e.data.stage === stage).at(-1)!.data.results as any[];
  return { hub, l, made, asked, drive, results, url: `http://127.0.0.1:${port}`, end: async () => { await l.close(); await live?.stop(); await hub.close(); rmSync(dir, { recursive: true, force: true }); } };
}
const it = (name: string, screen: string, fn: (w: Awaited<ReturnType<typeof world>>) => Promise<void>) => test(name, { skip: ADMIN ? false : "set DATABASE_URL to run this", timeout: 200_000 }, async () => { const w = await world(screen); try { await fn(w); } finally { await w.end(); } });
const outcomes = (r: any[]) => Object.fromEntries(r.map((g) => [g.id, g.outcome]));
const yes = { approval: { decision: "approve" } };

it("a product that did not exist goes live with one screen", SCREEN, async (w) => {
  const start = w.hub.ref("main"), s = await w.drive(yes, (x) => x.waiting.some((q) => q.why !== "approval")); assert.equal(s.state, "finished", JSON.stringify(s.waiting));
  const main = w.hub.ref("main")!; assert.notEqual(main, start); assert.equal(w.hub.pulls.length, 1);
  assert.deepEqual(w.asked.map((a) => a.topic.split("@")[0]!.split("#")[0]), ["define", "plan", "ship"], "three questions, and none about the release");
  assert.ok((await w.results("define")).some((g) => g.id === "hidden-tests" && g.outcome === "pass" && /1 of 1 hidden tests fail/.test(g.detail)), "the first code has no screen");
  const build = outcomes(await w.results("build")); for (const id of ["env-declared", "pipeline-files", "packages", "tests", "hidden-tests"]) assert.equal(build[id], "pass", id);
  const live = await w.results("live"); assert.deepEqual(outcomes(live), { "live-version": "pass", "live-tests": "pass" }); assert.match(live[1].detail, /1 of 1 hidden tests passed on the live product/);
  assert.deepEqual(w.made, [main]); assert.deepEqual(w.hub.deployments.map((d) => [d.sha, d.task, d.environment]), [[main, "deploy", "production"]]); assert.deepEqual((await w.l.store.releases()).map((r) => [r.state, r.commit, r.previous]), [["live", main, null]]);
  assert.deepEqual(await (await fetch(`${w.url}/version`)).json(), { commit: main }); assert.match(await (await fetch(w.url)).text(), /No note yet/);
});
it("a first screen that breaks only when it is live is a question for a person, and nothing goes back by itself", ONLY_LIVE_BROKEN, async (w) => {
  const s = await w.drive(yes, (x) => x.waiting.some((q) => q.why !== "approval")), q = s.waiting[0]!; assert.equal(q.why, "release failed", JSON.stringify(s));
  assert.equal(outcomes(await w.results("build"))["hidden-tests"], "pass", "nobody could see it before"); assert.deepEqual(outcomes(await w.results("live")), { "live-version": "pass", "live-tests": "fail" });
  assert.match(q.reason, /no earlier version that was proven live/); assert.match(q.reason, /AC-1/); assert.deepEqual(q.allowed, ["retry", "stop"]);
  const main = w.hub.ref("main"); assert.deepEqual(w.hub.deployments.map((d) => [d.sha, d.task]), [[main, "deploy"]]); assert.deepEqual((await w.l.store.releases()).map((r) => r.state), ["held"]); assert.equal((await fetch(w.url)).status, 500, "it is left as it is, for a person to look at");
  assert.equal((await w.drive({ ...yes, "release failed": { decision: "stop" } })).state, "stopped"); assert.deepEqual((await w.l.store.releases()).map((r) => r.state), ["failed"]); assert.deepEqual(w.hub.deployments.map((d) => d.task), ["deploy"]);
});
