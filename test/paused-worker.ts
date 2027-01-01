// One engine process for runs with a design, with the real check of the hidden tests and a pretend product. replay.test.ts starts it. The engine of 1 January 2027 wrote its log with this file too.
import { appendFileSync, existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { serve } from "../src/engine/engine.ts";
import { Store } from "../src/engine/store.ts";
import { AgentError, type Agent, type Check } from "../src/engine/types.ts";
import { FakeAgent, FakeWorld, fakeChecks } from "../src/fake/fake.ts";
import { hiddenTests } from "../src/runner/hidden.ts";
import { Home } from "../src/runner/home.ts";
import type { Parts } from "../src/runner/runner.ts";

const [dir, url] = process.argv.slice(2) as [string, string], { script, crashes } = JSON.parse(readFileSync(path.join(dir, "setup.json"), "utf8"));
/** "designs": for each run, what happens to its first attempts at a design. "killed": the engine dies under the agent, and after the restart its sandbox does not answer. "late": it was paid for and brought nothing. */
const designs: Record<string, ("killed" | "late")[]> = script.designs ?? {}, file = path.join(dir, "crashes.txt"), seen = () => (existsSync(file) ? readFileSync(file, "utf8").split("\n") : []);
const crash = (point: string) => { if (!crashes || !new RegExp(crashes).test(point) || seen().includes(point)) return; appendFileSync(file, `${point}\n`); process.kill(process.pid, "SIGKILL"); for (;;); };
const fake = new FakeAgent(dir, script);
const agent: Agent = { async work(i) {
  const how = i.stage === "design" ? designs[i.run]?.[Number(i.key.split("/").at(-1)) - 1] : undefined, again = seen().includes(i.key); if (how === "killed" && again) throw new Error("the sandbox service did not answer");
  const r = await fake.work(i);
  if (how === "killed") { appendFileSync(file, `${i.key}\n`); process.kill(process.pid, "SIGKILL"); for (;;); }
  if (how === "late") throw new AgentError("the agent did not finish in 40 minutes", 0.3);
  return r;
} };
const home = new Home(mkdtempSync(path.join(tmpdir(), "factory-home-"))), passes: Check = async () => ({ pass: true }); home.prepare();
/** The pretend product runs in no sandbox. Before the change nobody can share a note. After it the hidden tests pass, unless the change is "faulty": then a stranger can read the note. */
const hidden: Check = (g) => {
  const box = { write: async () => {}, start: async () => {}, close: async () => {}, read: async () => null, run: async (x: string) => {
    if (!x.includes("/tmp/jar-")) return { code: 0, output: "" };
    const open = x.includes("/hidden-path/2'") ? g.artifact.body.faulty : g.stage.output !== "requirements", b = (t: string) => Buffer.from(t).toString("base64"); return { code: 0, output: `${open ? 200 : 404} 0.01\n--- 0\n\n---\n${b(`HTTP/1.1 ${open ? 200 : 404} X\r\n\r\n`)}\n---\n${b(open ? "hidden-value" : "nothing")}` };
  } };
  return hiddenTests({ home, sandboxes: { find: async () => null, create: async () => box }, repos: { head: async () => "b", files: async () => Buffer.from("") } } as unknown as Parts)(g);
};
const store = new Store(url), checks: Record<string, Check> = { ...fakeChecks, packages: passes, "security-scan": passes, "pull-request": passes, "main-branch": passes, "hidden-tests": hidden };
if (script.no_browser) checks.prototype = async () => { throw new Error("the screens could not be looked at: no display"); };
const engine = await serve(url, { store, agent, effector: new FakeWorld(dir), checks, sourceCheck: async () => true, today: () => "2026-12-28", pauseMs: () => 20, crash }, 20);
process.on("SIGTERM", async () => { await engine.stop(); await store.close(); process.exit(0); });
