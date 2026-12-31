// One real engine process for the live test. It can kill itself once at every risky point, or only at those that fit a pattern.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { serve } from "../../src/engine/engine.ts";
import { Store } from "../../src/engine/store.ts";
import { DATABASE, gatewayHost } from "../../src/local.ts";
import { LocalBranches } from "../../src/runner/branch.ts";
import { changeChecks } from "../../src/runner/checks.ts";
import { Repos } from "../../src/runner/git.ts";
import { Home } from "../../src/runner/home.ts";
import { LiteLLM } from "../../src/runner/litellm.ts";
import { openVault } from "../../src/runner/vault.ts";
import { Runner, sandboxChecks } from "../../src/runner/runner.ts";
import { OpenSandbox } from "../../src/runner/sandbox.ts";

const [root, crashes, only] = process.argv.slice(2) as [string, string | undefined, string | undefined];
const seen = new Set(crashes && existsSync(crashes) ? readFileSync(crashes, "utf8").split("\n") : []);
const crash = (point: string) => { if (!crashes || seen.has(point) || (only && !new RegExp(only).test(point))) return; appendFileSync(crashes, `${point}\n`); process.kill(process.pid, "SIGKILL"); for (;;); };
const home = new Home(), repos = new Repos(home, root), store = new Store(DATABASE);
await openVault(home);
const parts = { home, repos, gateway: new LiteLLM(home), sandboxes: new OpenSandbox(), gatewayHost, pollMs: 300, crash };
await serve(DATABASE, { store, agent: new Runner(parts), effector: new LocalBranches(repos), checks: { ...changeChecks, ...sandboxChecks(parts) }, sourceCheck: async () => true, today: () => "2026-12-28", crash }, 50);
