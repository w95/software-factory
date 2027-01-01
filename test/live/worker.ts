// One real engine process for the live test. It can kill itself once at every risky point, or only at those that fit a pattern.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { serve } from "../../src/engine/engine.ts";
import { Store } from "../../src/engine/store.ts";
import { DATABASE, gatewayHost } from "../../src/local.ts";
import { GitHub } from "../../src/git-host/github.ts";
import { Effects, PullRequests } from "../../src/git-host/pull-requests.ts";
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
// With a pretend GitHub, the work goes through a pull request there. Without one, it is saved as a branch of the repository on this machine.
const github = process.env.FACTORY_TEST_GITHUB, home = new Home(), host = github ? new GitHub(home, github) : null, repos = host ? new Repos(home, root, github, (r) => host.login(r, "read")) : new Repos(home, root), store = new Store(DATABASE);
const pulls = host && new PullRequests(host, repos, (r) => store.events(r), { quietMs: 200, settleMs: 100, crash });
await openVault(home);
const parts = { home, repos, gateway: new LiteLLM(home), sandboxes: new OpenSandbox(), gatewayHost, pollMs: 300, crash };
await serve(DATABASE, { store, agent: new Runner(parts), effector: pulls ? new Effects({ "pull-request": pulls, merge: pulls }) : new LocalBranches(repos), checks: { ...changeChecks, ...sandboxChecks(parts), ...(pulls ? { "pull-request": pulls.check, "main-branch": pulls.main } : {}) }, sourceCheck: async () => true, today: () => "2026-12-28", crash }, 50);
