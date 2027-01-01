// An engine for trials, started and killed by the tests. Its agent does what the text of its role says, and the changes that it makes are not real.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { serve } from "../src/engine/engine.ts";
import { hashOf } from "../src/engine/hash.ts";
import { Store } from "../src/engine/store.ts";
import { AgentError, type Agent, type Body, type Check } from "../src/engine/types.ts";
import { FakeAgent, FakeWorld, fakeChecks } from "../src/fake/fake.ts";

const [dir, url] = process.argv.slice(2) as [string, string];
const { crashes, script } = JSON.parse(readFileSync(path.join(dir, "setup.json"), "utf8"));
const file = path.join(dir, "crashes.txt"), seen = new Set(existsSync(file) ? readFileSync(file, "utf8").split("\n") : []);
const crash = (point: string) => { if (!crashes || seen.has(point) || (typeof crashes === "string" && !new RegExp(crashes).test(point))) return; appendFileSync(file, `${point}\n`); process.kill(process.pid, "SIGKILL"); for (;;); };
const normal = new FakeAgent(dir, script);

/** In a role's text, "faulty 2" means that its change meets the requirements only in every second run, "cost 0.3" is the price of an attempt, and so on. */
const agent: Agent = { async work(i) {
  const text = i.settings.text, says = (word: string) => Number(text.match(new RegExp(`\\b${word} ([\\d.]+)`))?.[1] ?? NaN), cost_usd = says("cost") || 0.1;
  if (!i.run.startsWith("trial-")) return normal.work(i);
  appendFileSync(path.join(dir, "agent.jsonl"), JSON.stringify({ key: i.key, at: Date.now(), input: i }) + "\n");
  await new Promise((r) => setTimeout(r, says("slow") || 0));
  if (text.includes("lazy")) throw new AgentError("the agent changed nothing", cost_usd, [], "", true);
  if (text.includes("no gateway")) throw new AgentError("the gateway is away", cost_usd);
  if (i.output === "plan") { const names = text.match(/packages (\S+)/)?.[1]?.split(",") ?? [], hosts = text.match(/hosts (\S+)/)?.[1]?.split(",") ?? [], changes = [{ component: "app", task: "Share it", ...(names.length && !i.feedback ? { packages: names.map((name) => ({ name, why: "It helps" })) } : {}), ...(hosts.length ? { hosts: hosts.map((name) => ({ name, why: "It has the rates" })) } : {}) }]; return { body: { phases: text.includes("two parts") ? [{ name: "One", changes }, { name: "Two", changes }] : [{ name: "All", changes }] }, cost_usd }; }
  const nr = Number(i.run.match(/-(\d+)$/)![1]), faulty = Math.ceil(nr / 2) % says("faulty") === 0;
  const body: Body = { note: text, base: i.product.components.app!.at!.commit, patch: "", ...(faulty ? { faulty } : {}), ...(text.includes("breaks") ? { breaks: true } : {}) };
  return { body: { ...body, version: hashOf([body, i.key]).slice(0, 10) }, cost_usd };
} };
const passes: Check = async (g) => { appendFileSync(path.join(dir, "checked.jsonl"), JSON.stringify({ key: g.key, component: g.component, hosts: g.allow_hosts }) + "\n"); return { pass: true }; };
const hidden: Check = async (g) => { if (g.artifact.body.breaks) throw new Error("the sandbox is away"); return fakeChecks["hidden-tests"]!(g); };
const store = new Store(url);
const engine = await serve(url, { store, agent, effector: new FakeWorld(dir), checks: { ...fakeChecks, command: passes, packages: passes, "security-scan": passes, "tests-kept": passes, "env-declared": passes, "pipeline-files": passes, "hidden-tests": hidden }, sourceCheck: async () => true, today: () => "2026-12-28", crash, pauseMs: () => 50, faultMs: 0 }, 20);
process.on("SIGTERM", async () => { await engine.stop(); await store.close(); process.exit(0); });
