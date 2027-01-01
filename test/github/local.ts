// Runs a product's own commands as processes of this machine, where the factory would use a sandbox. Only for tests, and only with code that a test wrote.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { runScenario, send, today } from "../../src/quality/accept.mjs";
import type { Check, Component } from "../../src/engine/types.ts";
import { ranNothing, sandboxEnv } from "../../src/runner/checks.ts";
import { run, type Repos } from "../../src/runner/git.ts";
import type { Home } from "../../src/runner/home.ts";

export const freePort = () => new Promise<number>((ok) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address() as AddressInfo; s.close(() => ok(port)); }); });
/** Starts a command in a folder with these settings and no others, and waits until the product answers there. */
export async function startIn(cwd: string, command: string[], env: Record<string, string>, ready: string): Promise<{ url: string; stop: () => Promise<void> }> {
  const child = spawn(command[0]!, command.slice(1), { cwd, env: { PATH: process.env.PATH!, ...env }, stdio: ["ignore", "ignore", "pipe"] }), url = `http://127.0.0.1:${env.PORT}`; let said = "";
  child.stderr.on("data", (d) => (said += d)); const gone = new Promise<void>((r) => child.once("close", () => r()));
  const stop = async () => { child.kill("SIGTERM"); await gone; };
  for (let n = 0; n < 200 && child.exitCode === null; n++) { if (await fetch(url + ready).then((r) => r.status === 200, () => false)) return { url, stop }; await new Promise((r) => setTimeout(r, 50)); }
  await stop(); throw new Error(`the product does not start: ${said}`);
}

/** The tests of the product, and its hidden tests before and after the change. They judge as src/runner/hidden.ts does. */
export function localChecks(home: Home, repos: Repos): Record<string, Check> {
  const inFiles = async <T>(c: Component, base: string, patch: string | undefined, fn: (dir: string) => Promise<T>) => { const dir = mkdtempSync(path.join(tmpdir(), "product-")); try { await run("tar", ["-xzf", "-", "-C", dir], { input: await repos.files(c, base, patch) }); return await fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); } };
  return {
    command: async (g) => {
      const c = g.product.components[g.component!]!, { base, patch } = g.artifact.body as { base: string; patch: string };
      return inFiles(c, base, patch, async (dir) => { try { const out = (await run("sh", ["-c", c.commands[g.run!]!], { cwd: dir, env: { ...sandboxEnv(c), NODE_TEST_CONTEXT: "" } })).toString(); return { pass: !ranNothing(out), detail: out }; } catch (e) { return { pass: false, detail: (e as Error).message }; } });
    },
    "hidden-tests": async (g) => {
      const before = g.stage.output === "requirements", [c] = Object.values(g.product.components) as [Component], wanted = (before ? g.artifact : g.requirements!).body as any, { base, patch } = before ? { base: await repos.head(c), patch: undefined } : (g.artifact.body as { base: string; patch: string });
      return inFiles(c, base, patch, async (dir) => {
        const p = await startIn(dir, ["sh", "-c", c.start!.command], { ...sandboxEnv(c), PORT: String(await freePort()) }, c.start!.ready), results: any[] = [];
        try { for (const s of wanted.hidden.scenarios) results.push(await runScenario((q: unknown) => send(p.url, q, 5000), s, c.start!.values)); } finally { await p.stop(); }
        const failed = results.filter((r) => !r.passed), evidence = [home.save(g.key, "hidden-tests.json", JSON.stringify({ results }))];
        const now = results.map((r, n) => today(wanted.hidden.scenarios[n], r));
        return { pass: before ? now.includes("notices") && !now.includes("broken") : !failed.length, detail: `${failed.length} of ${results.length} hidden tests fail`, evidence };
      });
    },
  };
}
