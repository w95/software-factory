// A world in which changes go live: the real parts of the factory, a pretend GitHub and a pretend product that people use.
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

const pair = generateKeyPairSync("rsa", { modulusLength: 2048 }), pem = pair.privateKey.export({ type: "pkcs1", format: "pem" }).toString();
export const TOKEN = "live-token/with+signs=1", add = (name: string) => [{ name: `Add ${name}`, changes: [{ component: "app", task: "Greet people" }] }];
export const scenario = (id: string, request: object, expect: object) => ({ id, title: `Secret greeting ${id}`, covers: ["AC-1"], new_from: 1, steps: [{ request, expect }] });
const greets = scenario("S-1", { path: "/greet", headers: { authorization: "Token {{token}}" } }, { status: 200, body_contains: "Hello" });
const wish = (scenarios: object[]) => ({ title: "Greet", outcome: { goal: "People feel welcome", metric: { name: "Visits", source: "a count", baseline: 0, target: 1 }, review_after_days: 7 }, acceptance: [{ id: "AC-1", text: "Somebody who opens the page is greeted" }], hidden: { scenarios } });
type Does = "ok" | "fail" | "hang" | "break and fail" | "lie";
export interface World { live?: Partial<LiveRule>; /** All points, or those that fit a pattern. */ crashes?: boolean | string; scenarios?: object[]; first?: string; mayDeploy?: boolean; settings?: object; /** How long something of the factory may be broken before a person is asked. */ faultMs?: number; secret?: string; /** What the pipeline does with each deployment, in order. After the list it works. */ pipeline?: Does[]; }

export async function world(o: World = {}) {
  const todo = [...(o.pipeline ?? [])], site = { commit: "", up: true, seen: [] as string[], asked: 0, /** GitHub answers nothing. */ away: false, /** GitHub answers this to every question about deployments. */ odd: 0 };
  const hub = await pretendGitHub({ "src/app.js": "export const a = 1;\n", "README.md": "Shop\n" }, { mayDeploy: o.mayDeploy, down: () => site.away, odd: () => site.odd, pipeline: (d, report) => {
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
  const l = await lab({ worker: "github/worker.ts", github: hub.url, phases: add(o.first ?? "one"), crashes: o.crashes, ...(o.faultMs === undefined ? {} : { faultMs: o.faultMs }), ...{ live: o.settings ?? {}, requirements: wish(o.scenarios ?? [greets]) } });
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
export type W = Awaited<ReturnType<typeof world>>;
export const it = (name: string, o: World, fn: (w: W) => Promise<void>) => test(name, { skip: ADMIN ? false : "set DATABASE_URL to run this", timeout: 300_000 }, async () => { const w = await world(o); try { await fn(w); } finally { await w.end(); } });
export const until = async (w: W, what: string, fn: () => unknown) => { for (let n = 0; n < 1500; n++) { if (await fn()) return; await sleep(20); } throw new Error(`never happened: ${what}\n${w.l.errors()}`); };
/** One good release first, so that there is something to go back to. */
export const good = async (w: W) => { const s = await w.drive(); assert.equal(s.state, "finished", JSON.stringify(s.waiting)); return w.site.commit; };
