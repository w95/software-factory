// One engine with the real pull request part and an agent that writes real patches, but no sandbox and no model.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { serve } from "../../src/engine/engine.ts";
import { Store } from "../../src/engine/store.ts";
import type { Agent, AgentResult, Check } from "../../src/engine/types.ts";
import { fakeChecks } from "../../src/fake/fake.ts";
import { GitHub } from "../../src/git-host/github.ts";
import { Effects, PullRequests } from "../../src/git-host/pull-requests.ts";
import { LiveReleases } from "../../src/releases/releases.ts";
import { Repos, run } from "../../src/runner/git.ts";
import { Home } from "../../src/runner/home.ts";
import { packagesCheck } from "../../src/runner/packages.ts";
import { BEHIND, type Parts } from "../../src/runner/runner.ts";
import { localChecks } from "./local.ts";

const [dir, url] = process.argv.slice(2) as [string, string], { github, crashes, live, writes, faultMs } = JSON.parse(readFileSync(path.join(dir, "setup.json"), "utf8"));
const file = path.join(dir, "crashes.txt"), seen = new Set(existsSync(file) ? readFileSync(file, "utf8").split("\n") : []);
const crash = (point: string) => { if (!crashes || seen.has(point) || (typeof crashes === "string" && !new RegExp(crashes).test(point))) return; appendFileSync(file, `${point}\n`); process.kill(process.pid, "SIGKILL"); for (;;); };
const home = new Home(path.join(dir, "home")), host = new GitHub(home, github); home.prepare();
const repos = new Repos(home, dir, github, (r) => host.login(r, "read")), store = new Store(url);
/** Writes greet() with a mistake first. Repairs what it is told to. */
const agent: Agent = { async work(i): Promise<AgentResult> {
  appendFileSync(path.join(dir, "agent.jsonl"), JSON.stringify({ key: i.key, stage: i.stage, feedback: i.feedback }) + "\n");
  if (i.stage === "plan") return { body: { phases: JSON.parse(readFileSync(path.join(dir, "setup.json"), "utf8")).phases }, cost_usd: 0.1 };
  if (i.stage === "define") return { body: JSON.parse(readFileSync(path.join(dir, "setup.json"), "utf8")).requirements, cost_usd: 0.1 };
  const c = i.product.components[i.component!]!, head = await repos.head(c), old = i.previous?.body as any, tmp = path.join(dir, `w-${createHash("md5").update(i.key).digest("hex")}`);
  const moved = old ? await repos.move(c, old.base, old.patch, head) : null;
  let patch: string;
  // A test can also give the files that the agent writes.
  if (writes) patch = await repos.replace(c, head, moved?.patch ?? null, writes);
  else if (moved && i.feedback!.endsWith(BEHIND)) patch = moved.patch;
  else {
    await run("rm", ["-rf", tmp]); await run("mkdir", ["-p", tmp]); await run("tar", ["-xzf", "-", "-C", tmp], { input: await repos.files(c, head, moved?.patch || undefined) });
    const git = (...a: string[]) => run("git", ["-c", "user.name=a", "-c", "user.email=a@a", ...a], { cwd: tmp }), f = path.join(tmp, "src/app.js");
    let text = readFileSync(f, "utf8").replace(/<<<<<<< .*\n([\s\S]*?)=======\n([\s\S]*?)>>>>>>> .*\n/g, "$1$2");
    if (!text.includes("greet")) text += 'export const greet = (n) => "Helo " + n;\n';
    if (/Hello/.test(i.feedback ?? "")) text = text.replace("Helo", "Hello");
    if (/exclamation/.test(i.feedback ?? "")) text = text.replace("+ n;", '+ n + "!";');
    if (i.phase!.name === "Second") text += "export const bye = 1;\n";
    const add = i.phase!.name.match(/^Add (\w+)$/)?.[1]; if (add) text += `export const ${add} = 1;\n`;
    // The patch must start from the files at "head".
    const tree = path.join(tmp, "..", "o"); await run("rm", ["-rf", tree]); await run("mkdir", ["-p", tree]); await run("tar", ["-xzf", "-", "-C", tree], { input: await repos.files(c, head) });
    const before = readFileSync(path.join(tree, "src/app.js"), "utf8"); writeFileSync(f, before);
    await git("init", "-q"); await git("add", "-A"); await git("commit", "-qm", "base"); writeFileSync(f, text); await git("add", "-A");
    patch = (await git("diff", "--cached", "--binary")).toString();
  }
  return { body: { version: createHash("sha256").update(`${head}\n${patch}`).digest("hex").slice(0, 12), base: head, patch, files: await repos.touched(patch), summary: "Add a greeting" , tests: "pass" }, cost_usd: 0.1 };
} };
const pulls = new PullRequests(host, repos, (r) => store.events(r), { quietMs: 200, settleMs: 100, crash });
// In a sandbox these would try the change. Here it is written down which ones failed, as src/runner/hidden.ts does.
const hidden: Check = async (g) => { const failed: string[] = JSON.parse(readFileSync(path.join(dir, "setup.json"), "utf8")).failsBefore ?? []; return { pass: !failed.length, evidence: [home.save(g.key, "hidden-tests.json", JSON.stringify({ results: failed.map((id) => ({ id, covers: ["AC-1"], passed: false, detail: "" })) }))] }; };
const releases = live ? new LiveReleases(store, host, repos, home, { lookMs: 10, minuteMs: 1500, crash, ...live }) : undefined;
const engine = await serve(url, { store, agent, effector: new Effects({ "pull-request": pulls, merge: pulls, ...(releases ? { deploy: releases, rollback: releases } : {}) }), ...(releases ? { releases } : {}), checks: { ...fakeChecks, "hidden-tests": hidden, ...(writes ? { ...localChecks(home, repos), packages: packagesCheck({ home, repos } as Parts), "security-scan": async () => ({ pass: true, detail: "Not looked at in this test" }) } : {}), ...(releases ? { "live-version": releases.versionCheck, "live-tests": releases.testCheck } : {}), "pull-request": pulls.check, "main-branch": pulls.main }, sourceCheck: async () => true, today: () => "2026-12-29", crash, pauseMs: () => 60, ...(faultMs === undefined ? {} : { faultMs }) }, 20);
process.on("SIGTERM", async () => { await engine.stop(); await store.close(); process.exit(0); });
