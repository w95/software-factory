# Handover

Updated 2 January 2027.

## State

| Item | State |
| --- | --- |
| Blueprint | Approved |
| Step 1, engine with a pretend agent | Done, pass test met |
| `src/quality/` | Hidden HTTP tests are used by the engine since 30 December. Feature contracts and goal check, kept from earlier, are not yet |
| Step 2, first half: factory files, runner, gateway, test gate, evidence files | Done. One real run on Enrike's Mac with a real model through OpenRouter, 29 December |
| Step 2, second half: GitHub, CI results, pull request follow-up, merging | Done. First real pull request merged on 29 December |
| Kubernetes | The factory runs on the Hetzner server since 30 December, see "The server". The one in OrbStack on Enrike's Mac is off, with its data kept |
| Second product, `linkding/` | In use. The copy is `w95/linkding`, first change merged |
| Web page, `ui/` | The only page since 31 December: chat, projects, runs, answers, metrics, see "The new page". On the server Cloudflare's login is the only one, see "Names on the internet". Elsewhere one key. No roles yet |
| Claude operates the factory (MCP), `src/web/mcp.ts` | On the branch `factory-mcp`, not merged and off. Tested with our own client only. Needs settings at Cloudflare, see "Claude operates the factory" |
| Previews, `src/previews/` | On the branch `preview-addresses`, not merged and off. Needs settings at Cloudflare, see "Previews" |
| Second review, security scan, warning about weakened tests | Done. Three real models compared on 29 December, GLM 5.4 chosen. Not yet used in a real run |
| Step 2, second half: hidden scenarios | Done, see "Requirements and hidden tests". First real run on 30 December |
| Step 4, first half: research | Built, on a branch. Tested with the real gateway and pretend issues. Not yet run with the real GitHub, see "Research, 31 December" |
| Step 4: design and prototypes | Built, pull request 41. Tested with real sandboxes and a pretend model, and by hand with the real linkding. No run with a real model yet, see "Design, 31 December" |
| Step 5, first half: deploy and rollback | Built, pull request 45. On for linkding since 1 January 2027. One real deployment went through, but no release by the factory itself yet, see "Deploy and rollback, 31 December" |
| Step 4: mapping an existing product | Built, pull request 40. No real model has made a map yet, see "Mapping an existing product, 1 January 2027" |
| A new product from nothing to its first live screen | Built, merged as pull request 50 on 1 January. Tested with a pretend GitHub, a pretend agent and a real small product. Nothing real was deployed, see "A new product, 1 January 2027" |
| A second round for a review that was cut off | On the branch `second-review-round`, not merged. Tested with real sandboxes and a pretend model. No real model has done a second round yet, see "A second round for a review, 1 January 2027" |
| Requests from GitHub issues | Live since pull request 38. The first real sorting of linkding worked, and the first real issue became a merged change. Better joining of repeats and the hint "probably built already" were merged as pull request 46 on 1 January, see "Requests, 31 December" |
| Learning from results: what became of each merge, trials of a role | Built, pull request 39. Tested with real sandboxes and a pretend model. No real model has run a trial yet, see "Measured results, 1 January" |
| Step 5, a part: live faults become approved repairs | Built, merged as pull request 42 on 1 January. The live test passed on `8722251`, before pull request 47 was taken in. Sentry, GitHub and the model were pretend, see "Live faults, 1 January" |
| Faults of the factory, the stop button, shorter reviews, broken hidden tests, costs after a restart | On the branch `run-control`, pull request 43, not merged. Main up to pull request 52 is in it. The live test passed in both modes on 1 January, before 46, 49, 50 and 52 were taken in, see "The live test, 1 January 2027" and "Together with releases, 1 January 2027" |
| `../demo-product` | The test product for step 2. Its AgentRail gates belong to the old plan |
| SuperPlane at `superplane.solocorp.co` | Left from the old plan and not needed. Do not touch the server unless Enrike asks |

The old SuperPlane files were removed. They are in git history at `e3639d6`.

## What step 1 proved

- One run with five services and three phases was killed at 124 different points, then finished with the same
  log and the same effects, in the same order, as a run that was never interrupted.
- Five more runs were killed 47 times at random moments, with the same result.
- With the "look before applying" check removed, the test fails with repeated effects, so it does detect the fault.

## What it did not prove

- Everything outside the engine was pretend. An agent call cut off by a crash is made again, so it can cost
  money twice. Its result is recorded once.
- A new engine version cannot continue a run that an older version started.
- One engine process only. A database lock enforces this.

## Good to know

- DBOS abandons a workflow after 100 restarts by default. `NEVER_GIVE_UP` in `engine.ts` raises that.
- Runs keep the factory version they started with, because the whole definition is stored with the run.

## Step 2, first half: what was proved

`npm run test:live` uses real Docker, OpenSandbox 1.3.1, LiteLLM 1.115.1 and Claude Code 2.1.358. Only the
model's answers are pretend.

- A request becomes a plan, a change, a repair after a failed test, and a commit on a new branch.
- Inside the sandbox there was no internet, no real key and only the allowed MCP tool.
- An agent that never stops was cut off by its budget. After the same failure twice, a person was asked.
- With the engine killed at 38 different points, the number of model calls was the same as without kills.

- A refused key or a missing model is reported within seconds. Harnesses repeat such calls silently for minutes.
- Only models with a price in `infra/prices.json` can be used. The gateway has no price for an unknown model, so its
  budget would never stop anything. Add the price when you add a model.

First run on Enrike's Mac, 29 December, found and fixed:

- **OpenRouter:** used when `ANTHROPIC_API_KEY` has no value and `OPENROUTER_API_KEY` has one. It accepts the same
  requests, model names, key header and prices, so only the gateway's address and key name change.
- **Git:** his Git refuses a bare repository found through the working folder (`safe.bareRepository` is `explicit`).
  The copies in `~/.software-factory/repos` are now named with `GIT_DIR`.
- **Leftover sandboxes:** a failure while code was put in a new sandbox left it running. It is now closed.
- **Plan prompt:** the real model named a new route as a contract, twice, and the plan check refused it. The prompt
  now lists the contract names that exist, or says there are none. The check's refusal says the same.
- **Result:** run `run-3ffd6499` finished with a real model for $0.27: plan, one build attempt, test gate, two
  approvals by Enrike, commit `97f3b5f` on `factory/run-3ffd6499/app` in `../demo-product`. Not pushed.
- **Commit title:** it was the first 72 characters of the summary, cut in the middle. The agent now writes a short title.
- **Guided run:** `first-run --root FOLDER` works for any folder with one product, also through GitHub. Tested in
  `test/live/guided.test.ts` with a pretend GitHub and model. It also builds the product's image.
- The live test counts every sandbox on the machine, so it fails while a real run has one open.

Known limits:

- An agent could weaken a test in its own change. `tests-kept` warns about it, and `hidden-tests` does not depend on them.
- `works-together` only accepts one component. Several need the shared test environment from step 3.
- Agents see the code without its history. Large files in Git LFS are not fetched.
- Keys added to `secrets.env` or the vault, or servers added to `tools.yaml` need `factory up` again.
- The engine talks to sandboxes through OpenSandbox's server proxy, which its makers call deprecated. It is the way
  that works when the server runs in a container.

## GitHub and Kubernetes, 29 December

Enrike decided: his Mac with Kubernetes is the first server; the factory merges after approval, and who merges must be a
setting; the second product is an ordinary open source project of our choice; start with a pretend GitHub.

How it works:

- `src/git-host/host.ts` is the small interface. `github.ts` is the only code that knows GitHub. `pull-requests.ts` has the
  effects `pull-request` and `merge` and the gate `pull-request`.
- GitHub is asked every time. What was already passed to an agent is read from the event log (`handled`), so a comment is
  used once, also after a crash.
- Three errors tell the engine what to do: `NotYet` (wait and look again), `NeedsRepair` (back to the agent), `AskPerson`.
- A gate with `watch: true` keeps looking while a person decides. Bad news takes the question back (`withdrawn`).
- A repair always starts from the newest main branch. If only that moved, no agent is needed, but all checks run again.
- A commit holds exactly the approved files. The merge names that commit, so GitHub refuses it if anything was pushed.
- The app cannot change workflow files: it does not have that permission.

Proved with a pretend GitHub that uses real Git and checks logins and permissions (`test/pull-requests.test.ts`): CI failure,
comments, review, strangers ignored, a push by somebody else, conflict, up-to-date rule, branch rules, both merge settings,
no CI result, a closed pull request, two phases, and kills at every risky point with one pull request and one merge.

In a real k3s cluster: a request became a merged pull request although the engine pod was deleted twice during agent work.
A plain pod among the sandboxes could reach the gateway, but not the database, OpenSandbox, the Kubernetes API or this machine.

First real pull request, 29 December: `run-e39e2171` on `w95/linkding`, "rename a tag with PATCH". One plan, one build, no
repair, 1384 tests in the clean sandbox, two approvals, merged as `7d0268f` by the app. $0.23, under 9 minutes, of which about
two and a half waited for Enrike. The merged files are the same as the approved ones.

- **Found and fixed:** the record did not say which CI checks passed. The gate now writes their names and the commit.
- **Found and fixed:** the guided run showed only the first reason for waiting.
- Not tried then with the real GitHub: a failed check, a review comment, a conflict. The last two were proved later.

Then `run-79fde195` (pull request 2) used one review comment on the real GitHub: the question was taken back, the agent
added one line, everything ran again, merged. $0.37. `run-3c900de2` (pull request 3) ran completely in OrbStack's cluster.

### The page, 29 December

- This page was replaced on 31 December, see "The new page". The rules here still hold.
- `src/web/`: `view.ts` turns the log into what a person sees, `server.ts` answers.
- It only reads the log and saves answers. It has no key of any service.
- **An approval is bound to what was shown.** The page calculates the hash of the versions it shows, as the engine does. If
  it is not the hash that waits, no approval is offered. An answer from an old page is refused.
- Access: a key in the first link, then a cookie. On the server Cloudflare's login instead, since 1 January 2027. Unknown names (DNS rebinding) and forms from other sites are refused.
  All text is escaped and no script from outside or inside the text can run.
- After a repair it shows what changed since the version before.
- OpenSandbox gave a new sandbox 60 seconds. The first start unpacks the image and needed longer, so it is 180 now.
- Missing: logins and roles, lessons, stopping a run that is working, messages. The queue came on 30 December.

### When CI breaks, 29 December

- `ci()` in `pull-requests.ts` sorts failures: already on the main branch (ask a person), first time (run again, needs the
  app permission "Actions: write"), again (the agent). The try number comes from GitHub, so a crash never causes a third try.
- `main-branch` is a gate for a stage after the merge. It only asks a person: undoing a merge is not automatic.
- The engine now also waits when GitHub is away before an agent starts (`agent.waiting`). Before, that used up repair rounds.
- `retry` without words looks at the same version again. Comments that were already passed on still go to the agent.
- Proved with the pretend GitHub only. Not covered: a deployment that breaks, and CI that is red for a reason that nobody sees
  in the log.

### Review and security scan, 29 December

Enrike agreed to three new open source tools and to a reviewer with another model than the builder.

- `weakened()` in `src/runner/checks.ts` reads the patch only. It never blocks.
- `src/runner/scan.ts` and `infra/scanners/`: Gitleaks 8.30.1, OSV-Scanner 2.8.1, Opengrep 2.2.0, fixed by fingerprint for both
  processor types, rules fixed by commit. Both versions of the touched files are scanned, and only what is new counts. The product's
  own scanner settings and "ignore this line" comments are not used, because a change could switch the scan off with them.
  No network, except `api.osv.dev` when a list of packages changed.
- What blocks: any new key, a package problem of severity 7 or more, a code rule that its makers call medium or high confidence.
- `src/runner/review.ts`: `readChange` runs the reviewer through the same `Runner` as every agent, `prove` checks its findings,
  `reviewCheck` is the gate. The same change is read once in a run, so a crash or a newer main branch does not pay twice.
- A check can now return `remarks`, `cost_usd`, `warn` (only a warning this time) and `skipped`. Its cost counts for the run's limit.
- A gate can name a `role`. The gateway sends model names with a slash to OpenRouter.
- `review-bench` puts known mistakes into real changes (`linkding/review-cases.yaml`). Each mistake was checked: the product's tests
  pass with it, and the test that was taken out fails.

First comparison with real models, on Enrike's Mac, 29 December: 30 reviews, 31 minutes, $5.18.

| Model | Known mistakes | Stopped a correct change | Each |
| --- | --- | --- | --- |
| `z-ai/glm-5.4` | 7 of 7 | 2 of 3 | $0.15 |
| `deepseek/deepseek-v4.1-flash-1214` | 6 of 7, really 7 | 3 of 3 | $0.02 |
| `openai/gpt-6.2-sol` | 6 of 7, really 7 | 2 of 2 | $0.39 |

- All three work in Claude Code through OpenRouter. GLM 5.4 stays the reviewer.
- **Marking fault, repaired:** DeepSeek's control described the mistake, so it failed on the right version and the finding did not
  count. Now only the proof runs there. GPT expected another correct answer than the real change, which still counts as missed.
- **The blocking rule was too strict.** The findings in correct changes were true but mostly rare. Enrike agreed: a finding now has an
  `impact`, and `stops()` in `review.ts` lets a proven but rare one through as a marked remark, except for security and regressions.
- **Second comparison, GLM only, with the new rule:** no correct change was stopped, but only 3 of 7 mistakes were. GLM saw all seven. Two were lost
  because its control file also held the failing test, one was marked wrong, one was called rare. Repaired: the reviewer leaves its tests as
  files and tries them with `/task/try`, which runs them as the factory will; a control in which at least one test passes is enough. Budget now $1.
  Not tried again with a real model: Enrike does not want more time spent on comparing models now. It is one line in the role file.
- True and still in `w95/linkding`: `bulk_archive` with more than about 32,000 ids is a server error; tag search does not ignore case
  outside A to Z on SQLite, like the bookmark search.

Not proved:

- The scanners were run on an Intel machine only. The files for Apple processors have fixed fingerprints but were never started.
- The question to `api.osv.dev` works, but not yet from inside a sandbox: the test machine has no direct way to the internet.
- A finding is proven by a test that the reviewer wrote. A wrong expectation can still stop the work; then a person decides.
- Changes to test settings, such as a list of tests to leave out, are not noticed by `tests-kept`.

Whether OrbStack enforces network policies is unknown; k3s on the server does. That is the second fence; the first one is inside every sandbox pod and does not need it.

linkding was chosen because it is a real product of medium size with tests and CI, under the MIT licence. Healthchecks was the
first idea, but its maintainer does not accept AI work. 1377 of its 1380 tests pass without internet; the other three
need IPv6 and run only on GitHub.

## The server, 30 December

Enrike approved the move. The factory runs in k3s on `root@5.222.201.152` (Hetzner, amd64, 8 cores, 30 GB). Only port 22 is open.

- **Use it with `./server.command`:** without words it opens the page under its name on the internet, and only without such a name through an SSH tunnel; `./server.command status` and the other commands work
  on the server. `node src/cli.ts ... --cluster` alone still means OrbStack. Never let both engines work: they would share one GitHub app.
- **Change it:** `sudo factory-deploy COMMIT` on the server, see "Developing on the server". `./server.command cluster up` from the Mac is the older way. It builds on the server's Docker, so no image for Apple processors gets there. An image that exists there
  is not built again, except the engine and the agent's.
- **Network:** `cluster up` puts the addresses of the cluster's machines in the policy `sandboxes`, because a public address is not in the private ranges.
  Tested with a plain pod and a real sandbox, also after a restart. The policy alone leaves the public internet open; the fence inside each sandbox closes it.
- **Moved:** 5 runs, the databases `factory` and `litellm`, and the engine's files, compared by content. The vault there was filled from this Mac's files.
  The 4 runs of the older Docker setup stayed on the Mac. The dumps are in `~/.software-factory/backup-before-server`.
- **Backups:** `infra/server/`, every day at 02:30 UTC to `/var/backups/factory`, 14 days. A failure leaves the unit `factory-backup` failed, but nobody
  is told. On 31 December and 1 January it failed: the check of a dump stopped reading early, and `kubectl exec -i` waited until the limit of 30 minutes.
  Now the check reads the whole dump and has a limit of its own. Restored once into an empty Postgres. `vault.key` is not in them: keep a copy of it away from the Mac too.
- **Back to the Mac:** `./server.command cluster down`, then `node src/cli.ts cluster up --root linkding --context orbstack`. Runs made on the server since
  the move must be copied back first. Not tried.
- **Restore the vault:** with the matching `vault.key` and `vault-admin.key` in `~/.software-factory`, run `./server.command cluster up`; scale `engine`, `web`, `gateway` and
  `openbao` to 0; in `postgres-0` run `dropdb -U factory vault`, `createdb -U factory vault`, `pg_restore -U factory -d vault --exit-on-error < vault.dump`; scale the four to 1. It opens by itself.
  Tested on 30 December in a separate Postgres and OpenBao: `vault.key` opened the backup, with both names and versions, and another key did not. The steps in a cluster were not tried.
- Not done yet: a real run on the server, a copy of the backups on another machine, a message when a backup fails.

## Names on the internet, 30 December

`factory.solocorp.co`, `gateway.solocorp.co` and `vault.solocorp.co` are open instead of tunnels, through Cloudflare's ordinary proxy.
Enrike did not want our own login page (Authelia) in front, so the login is Cloudflare Access: a code by email, only for the allowed address.

- Cloudflare signs a pass after the login. `src/access.ts`, in the pod `gate`, checks it for every request: signature, application, team, time. Coming from a
  Cloudflare address proves nothing, because anybody can send from there. If the keys could not be read for a day, nobody gets in.
- `infra/kubernetes/public.yaml`: Caddy (certificates) asks the gate about every path. Used only when `FACTORY_PAGE_DOMAIN` is set, which needs
  `FACTORY_ACCESS_TEAM` and `FACTORY_ACCESS_AUDIENCE`. Neither is a secret. The allowed address is only in Cloudflare.
- In Cloudflare it is one application, "Software factory", for all three names. Two paths skip Cloudflare's login ("public path overrides"), but not our check:
  `/.well-known/acme-challenge/*` on every name, without which the certificates cannot be renewed, and
  `/litellm/.well-known/litellm-ui-config` on the gateway. LiteLLM's page asks for that one without its cookie and otherwise stops with "Could not determine
  dashboard mode". Without a pass the gate answers "not found" there, which the page understands.
- Ports 80 and 443 lead to a pod, so they do not pass ufw. The policy `proxy` lets in only Cloudflare's list of addresses, read at each `cluster up`.
- `FACTORY_GATEWAY_DOMAIN` is refused until `FACTORY_GATEWAY_SHARED_LOGIN=off`. That turns off the login with the gateway's own key, so a personal
  admin account in LiteLLM must work first. The engine's own use of that key goes on working. The personal account is
  `enrike@factory.local`, its password is in `gateway-admin.key`. LiteLLM asks for a special character in passwords.
- **The page has no key of its own here** (Enrike, 1 January 2027: "remove it, we have CF anyway"). The gateway still asks for the LiteLLM account.
  - The page's process checks Cloudflare's pass itself on every request (`refused` in `src/access.ts`, `login` in `src/web/server.ts`). The gate alone would not be enough:
    it is asked only by the proxy, and another pod or a tunnel could call the page without it. The proxy hands the pass to the page only. The gateway, the vault and previews never see it.
  - Without a pass only `/healthz` answers, with the word "ok". A tunnel to the page (`kubectl port-forward`) therefore shows nothing. If Cloudflare is away, use the commands, for example `decide`.
  - Old links with a key open the page, and the key is dropped from the address. `web.key` is still made and must stay on the server: `factory-deploy` stops without the file.
  - Half of the two settings `FACTORY_ACCESS_*`, or no keys from Cloudflare at the start: the page does not start, and the pod before it stays. With neither setting, as in a local install, the key counts as before.
  - A browser sends Cloudflare's login along for other sites too. So every POST needs the page's own `Origin`, and `Sec-Fetch-Site` must not say anything but "same-origin".
  - Who is allowed is only in Cloudflare. The page does not compare the email, so whoever is added there can approve, under the name in `FACTORY_USER`.
  - During the first deployment the page refuses everybody for a short time: the new page starts before the proxy hands it the pass.
- Tests: `test/public.test.ts` and, with the real Caddy, `test/live/public.test.ts`.
- For the first minutes a new name can answer 525: its certificate is not there yet. Caddy tries again by itself.
- **The vault** (`FACTORY_VAULT_DOMAIN`): after Cloudflare's login comes OpenBao's own, method Username, user `admin`, password in `vault-admin.key`. A login lasts an hour.
  Its page asks for nothing without the cookie, so it needs no exception in Cloudflare. Our proxy refuses, for everybody, closing, opening and setting up the vault, a new root key,
  new recovery keys, `step-down` and `sys/raw` (`NEVER` in `src/public.ts`), so the button "Seal" does nothing there. All of that still works on the server.
  `infra/kubernetes/public-vault.yaml` lets only the proxy reach the vault, and is removed when the name is. The vault's own files are unchanged, so it does not restart.
  Live since 29 December, 22:15 UTC. Checked on the server: the vault kept running and open; the proxy and the engine reach it; the page, the gate and a plain pod among the sandboxes do not.
  Checked from outside on all three names: without a pass or with a forged one nobody gets in, and the server's own address does not answer. The refused paths were tried with a good pass only on the Mac.
- `server.command` sets all names. To take all off again: `FACTORY_PAGE_DOMAIN= ./server.command cluster up`;
  only the gateway: `FACTORY_GATEWAY_DOMAIN= ./server.command cluster up`; only the vault: `FACTORY_VAULT_DOMAIN= ./server.command cluster up`. The certificates stay. This was not tried on the server.

## New packages, 30 December

Enrike chose this and the run queue as the next two tasks: https://claude.ai/artifact/3E2ipZDao4vXDkmtz6zyQ5. Pull request 2, on the server since 30 December.

- `src/runner/packages.ts` does everything. A plan names packages for each component (`readPlan` refuses addresses, paths and options), a component says in its
  product file how to add and install them, and the check `packages` runs after the plan and after each build.
- **The image is not built again.** The engine in the cluster has no Docker. A sandbox that reaches only the registry installs what the lock file says, and the difference to the
  image is kept in `~/.software-factory/packages` and unpacked in every later sandbox. What nobody used for 60 days is deleted there.
- **Versions are chosen once for a run**, when the plan is checked. They are chosen again only if the main branch changed the lists in the meantime.
- **The lock file always comes from the factory.** Each repair starts with a right one again, and a conflict in it never reaches the agent.
- An attempt never has two sandboxes open: the one for packages is closed first. The run queue relies on this.
- linkding's image is now `factory/linkding:2`, because the agent's user must own `/opt/venv`. The next `cluster up` builds it.
- **Proved** with real sandboxes, Claude Code and a pretend model and registry (`test:live`): the package works without internet, a second one that was slipped into the
  lists is refused, an unknown name sends the plan back, and the engine can be killed at each step.
  With linkding's real code, its image and the real PyPI, `openpyxl` was installed and used in a test without internet, and `tomli-w` was refused. The tests there were two files, not all of them.
- **Proved on the server, in gVisor:** `run-fe877ead` planned and built an Excel export for linkding with `openpyxl` in one attempt (linkding pull request 9). The scan reached `api.osv.dev`
  through `exit`. The plan's task had asked the builder to change `uv.lock` itself; the builder rightly did not. The planner is now told that the factory writes these files.
- **Limits:** packages in a Dockerfile or in a script (`pip install x`) are not noticed. A product without `packages` gets a refusal for any change to a file that lists packages, also for a harmless one.

Small repairs at the same time: a test command that ran no test fails, `serve` checks the sources of knowledge notes, and an unknown run name is an error.
Still open from that list: a failed check on the real GitHub.

**A conflict on the real GitHub, 30 December:** `run-abf4051a` (linkding pull request 11) got one on purpose, and stopped: the engine's image has Git 2.39, and `git merge-tree --merge-base` needs a newer one.
So no change could be moved to a newer main branch on the server. All tests had passed, because the test machines have a newer Git. `Repos.move` now works with both, and GitHub's check
runs the Git tests in the engine's Debian too (`engine-git` in `ci.yml`). Git before 2.38 is too old.
- **Proved** after the update of the server: the same run went on, the agent kept both sides, all checks ran again, GitHub's checks were green, merged as `bdef51e6` after Enrike's approval.
- **Still not proved: a failed check on the real GitHub.** A browser test on master looked for the old button names and was meant to fail. The agent changed it while it resolved the conflict.

## Internet addresses for one change, 31 December

Enrike asked for it: an address is approved with the plan, like a new package, for every product.

- **In the plan:** each change can have `hosts`, a list of `{ name, why }`. `hostProblem` in `src/engine/checks.ts` accepts exact public names only. It refuses `*`, IP addresses in any
  spelling, ports, paths, logins, names of this machine, the network or the cluster, and the product's package registries. A wrong name sends the plan back with the reason.
- **Approval:** `plan-valid` adds a remark about what the approval means, so no factory file needs a new gate. A plan with an address is "risky", so a person is always asked. Where plans are
  never approved (`approval: never`), such a plan is refused. The approval belongs to the hash of the plan, so a changed list needs a new one.
- **Opening:** `reach` in `engine.ts` adds the approved names to `allow_hosts` for the work on that component, in all phases of that run: its agent, tests, review and proofs. It reads the plan
  only from `earlier`, which holds it after the approval. Hidden tests, previews, packages and the scan have lists of their own and get nothing of it. Work without a component gets nothing either.
- **Record:** the approval in the log (`decision.made`) has `opens`: component, name and reason. The page shows it in the log of the run.
- **`ENGINE_VERSION` stays `engine-3`:** no step was added or moved. Open runs have plans without `hosts` and go on as before.
- **The fence:** in gVisor `src/exit.ts` allows port 443 only, looks the name up itself, and refuses it if any address behind it is private. Nothing changed there. In plain containers
  OpenSandbox's own fence let an allowed name lead to a private address (seen on 31 December). `noInside` in `sandbox.ts` closes that, also for `allow_hosts`.
- **Limits:** in plain containers every port of an approved address is open, because OpenSandbox has no port for a name. A name in `allow_hosts` that leads to a private address no longer
  works there, as in gVisor; write the address itself. An approved address can receive everything that the agent sees.
- **Keys:** an address alone opens without any key. For a real test key see the next section.
- **Also a limit:** in gVisor the pass for `exit` is good for whoever holds it until its time ends. It does not know the sandbox, so a pass that got from one run into another would work there.
- **Tested** on 31 December with real sandboxes in Docker, Claude Code, a pretend model and the real `example.com` (`test:live`): closed for the planner, `*.example.com` sent back, open for
  the builder and the product's own tests after the approval, `www.iana.org` refused, and closed again in the next run. `test/hosts.test.ts` has the rest: names, approval, two runs side by side,
  kills around the approval, hidden tests. The proxy `exit` was tried with real names on the internet: other names, other ports, no pass and names that lead to private addresses were refused.
- **Not proved:** a run in a cluster with gVisor, and a real model that has to decide whether it needs an address.

## Test keys outside the sandbox, 1 January

Enrike said yes to it. For every product, nothing is specific to one. Not merged and not deployed. The README has the use of it.

- **In the plan:** an entry of `hosts` can have `key`: `{ name, variable, header, requests, most }`. `readKey` in `src/engine/keys.ts` is strict, and what is unclear goes back to the planner.
  The same file says which request is covered, for the plan and for the way out. Without `key` nothing is different from before.
- **The vault:** `kv/products/PRODUCT/test/NAME` holds the value and its one address. The engine may read one by its name and cannot list or write them. `keepPolicy` brings a vault
  that was set up earlier up to date at each `up` and `cluster up`, as the admin. A test compares `vault.hcl` with `ENGINE_POLICY`. On the server the command is `./server.command keys set ...`.
- **A loan:** `src/runner/loans.ts` lends the key to the way out while one attempt or one `command` check works: for two minutes, renewed every 15 seconds, and taken back at the end. It reads
  the vault each time and again each minute, so a new key needs no restart and a removed one stops. The address in the vault must be the address in the approved plan. A missing key is `NotYet`:
  no sandbox and no model key are opened. A check waits two hours like any other, then it asks a person.
- **Port 3129** of `exit` takes the loans. Each is encrypted and signed with a key made from `exit.key`, and has a time, so an old one cannot be sent again. Only the engine's pod gets there.
- **The way out:** `src/exit-keys.ts` opens HTTPS only for the address of a key, checks each request, overwrites the header and sends it on over a connection whose certificate it has verified.
  Without a loan it refuses; it never falls back to the unread way. A loan belongs to the first sandbox that uses it. Answers are searched for the key, also in base64, hex and large parts of it.
- **Certificates:** `src/authority.ts` makes an authority from `exit.key`, so there is no new file to keep or to lose. Only a sandbox with a key trusts it. If `exit.key` changes, sandboxes that work at that moment lose their way out.
- **Restarts:** the way out keeps keys only in memory and refuses everything until the engine lends again. An engine that is killed leaves a loan that ends after two minutes, and the next one goes on with it.
  The count of requests can be too low by what was sent in the last 15 seconds before the way out restarted. The evidence then says that requests may be missing.
- **`ENGINE_VERSION` stays `engine-3`:** lending is inside the steps that were there. Open runs have plans without `key`.
- **With the work of pull request 43:**
  - A lost sandbox: the key is taken back with it. The same attempt gets it again for its new sandbox, and the requests of both count together. Because it begins from nothing, it waits if the key is gone.
  - Stopping, and the last try (`settle` and `halt` in `runner.ts`): the key is taken back first. `Loans.left` does it for a loan that a killed engine left, and lends nothing. The list of requests is kept as evidence.
  - A check that an engine was killed in has a loan under a random name, which nobody can end. It ends after two minutes, and its sandbox is closed before that.
  - If the vault did not answer at the end, nobody can look for the key in the work. That is a `Fault`, so the work waits in its sandbox. A stopped run drops it.
  - Trials and repairs of live faults get no key. The plan is refused, and `keysOf` in `engine.ts` gives none whatever the plan says. `taskOf` leaves out old runs whose plan used a key.
  - Prototypes, `design-match`, previews, `repeats-fault`, `fault-gone`, releases and live tests get none: only the check `command` is given `keys`, and only for a component of an approved plan.
- **The page** has no access to the vault. The engine looks every 10 seconds whether the keys of open plans are saved, and writes only that into `factory.product_keys`.
- **`env-declared`** accepts the variable of an approved key for that component, with a remark that the real product needs it declared.
- **Limits:** the README lists them. Also: `_method` inside a form, which some frameworks read as another method, is not looked at, so list `POST` only where that does no harm. Parts of a file and resumed
  downloads are refused, because a part cannot be searched. The pass for an address without a key is still good for whoever holds it.
- **Tested** with made-up keys and a pretend API: `test/keys.test.ts` (the way out, also with curl, Python and Node), `test/loans.test.ts` (lending, restarts, the runner), `test/hosts.test.ts` (a whole run), and
  `test/live/vault.test.ts` with a real OpenBao.
- **Not proved:** the test in `test/live/cluster.test.ts` for a real gVisor sandbox is written but was not run. No run with a real model and a real service yet. Ruby was not tried.

## The queue, 30 December

Several runs can be started together. The README lists the limits. Built on the queues of DBOS, no new dependency.

- **Attempts wait, not runs.** One piece of work is an attempt of an agent, or one round of checks that uses a sandbox (`IN_SANDBOX` in
  `definition.ts`; a new check that opens a sandbox belongs there). It holds one sandbox at a time. Waiting for a person, CI or GitHub happens outside of it.
- **Money is set aside first.** `Store.reserve` adds the full budget of the attempt, or of the reviewer, to the table `factory.work`, together with what is
  spent this month according to the log. `release` takes it out when the real cost is in the log. If only other work is in the way, the run looks again
  later. If the month is used up, a person is asked (`why: "month"`), and the question goes away by itself when there is room.
- **The limits are in the database**, written by `up` and `cluster up` only. They count within a few seconds, also for runs that are going. Work that is going
  on is not stopped by a lower limit. A changed copy of a factory folder given to `start` does not change them.
- **`ENGINE_VERSION` is `engine-3`.** Finish or stop all runs before this version is put on the server; it does not continue older ones.
- **Tested:** `test/queue.test.ts`, the kill test (203 points and 55 random moments), and `test:live` with real sandboxes and a pretend model: three runs, at most
  two at once, two kills, the same number of model calls as without them.
- **Found on the way, repaired:** an engine killed while a sandbox was being made left that sandbox running until its time was over. Another with the same label
  is now removed when the new one is ready or closed. So after such a kill there can be one sandbox too many for a few seconds.
- **Repaired later:** an engine killed between saving an agent's result and closing its sandbox left that sandbox running until its time was over. The restart now closes it, and the kill
  test stops there too (`agent saved`).
- **Not covered:** `review-bench` does not wait in the queue, and only the gateway counts its cost. The gateway knows no limit for one product.
- **Not done yet:** a run with a real model on linkding. Enrike chose $20 a month for everything together (`max_month_usd` in `linkding/factory.yaml`; $25 since 31 December). To fit that, linkding now allows $1 for one attempt, $1 for one review (with $0.50 a real review used up its budget and gave no result), and asks at $2 for one run. So no builder starts once $19 is spent.

## Costs, 30 December

Enrike's rule for this: LiteLLM already calculates costs and tokens, so take them from there and do not calculate them again.

- **From LiteLLM:** `LiteLLM.costs` reads `/team/daily/activity` (cost, tokens and cache for each key, day and model) and `/key/list?status=deleted` (whose key it was). Both are
  free, and LiteLLM keeps them after a key is deleted. `/spend/report` and tags on keys need its paid licence, so the labels are in the key's metadata and name instead.
- **From the log:** only what LiteLLM cannot know: merges, extra attempts, lines, waiting for a person.
- **The way:** `src/costs/reader.ts` runs in the engine's process, outside of the workflows, and copies the rows into `factory.costs`. The page (`src/web/costs.ts`) puts both together.
  `ENGINE_VERSION` stays the same. The limits of a run and of the month still use the log.
- **Keys** now have a name like `linkding run-1234 build builder a-…`, the same labels as metadata, and an end: the time limit of the role plus one hour. An attempt that goes on after
  the engine was away for longer gets a new end, and its budget goes on counting. Keys made before this only know their run, so the page says "Before keys had labels".
- **Not covered:** what the server costs. Merges that were undone later are shown, see "Measured results, 1 January", but still count.

### Every call, 30 December

The page also shows every single model call, with the price that the provider really charged next to LiteLLM's number. Enrike wants "a clarity on each transaction", and later to choose
models by task. Budgets are not part of this.

- **One row for each call:** `LiteLLM.calls` reads `/spend/logs/v2`, which leaves out prompts and answers, and `factory.calls` keeps it under LiteLLM's `request_id`. So reading again adds
  nothing. An error is kept only as its code. LiteLLM's own cost and its parts are copied, not calculated: the price of reading includes the cache, the price of writing includes thinking.
- **When:** the same reader as above (`src/costs/reader.ts`), after the daily totals. The first time it goes back 12 months. After that it goes back 30 minutes before the last whole
  reading, and one day after a start and once an hour, because LiteLLM writes a call down only when it ends, under the time at which it began. If the gateway goes away in the middle, the time of
  the last whole reading stays.
- **What came out of it** is never stored in the row. `ledgerOf` in `src/costs/ledger.ts` joins the calls with the log when the page is read. The row holds the label of the attempt
  (`a-…`), and the log's keys give the same label (`src/runner/label.ts`), so component, first try or repair, checks and merge come from there. Reviews are found by the path of their evidence.
- **For the page:** `ledgerOf(month, calls, known)` gives plain JSON data, and `src/web/calls.ts` puts its amounts into words, so "not known" cannot turn into a zero on the way. It holds names, numbers and the outcome of checks, and no text of a check, an error or a hidden test.
- **Attempts that did not pass:** `failed` holds only what is known. `unknown` holds calls whose attempt the log does not know, `undecided` those of attempts that still work or were not
  checked. The page says "not known" or "not decided yet" for them, never $0.00. `unanswered` in every sum says how many calls got no answer; the old "settle" lines are among them.
- **Charged price:** LiteLLM throws away the `usage.cost` that OpenRouter sends, and its own `usage_object.cost` is only its own number again. OpenRouter's key must stay in the gateway, and
  its page for one call does not know the ids that LiteLLM keeps. So `infra/charged.py` runs inside LiteLLM, reads the price from the answer that passes through, and puts it into LiteLLM's own
  line (`spend_logs_metadata`). It opens no connection, reads no key, and does not hold the answer back. It replaces what an agent sends in that field.
- **Not known stays not known.** Anthropic sends no price, an answer that was broken off has none yet, and with a key of one's own at the provider OpenRouter's number is only its fee.
  All calls from before this change have none either. A sum always says for how many calls the price is known.
- **If the numbers differ:** the page says so when the single calls and LiteLLM's daily totals differ by half a cent or more.
- **Not proven:** that OpenRouter sends the price in a real streamed answer. Its guide says so, but its list of fields names `cost` only for answers that are not streamed. The tests use a pretend
  provider behind the real LiteLLM. After the first real run, look at one call on the page: if it says "not known", nothing is wrong with the counted costs, but the price has to come another way.
- **Names and keys in LiteLLM:** each provider's key stands once under `credential_list` in `litellm.yaml` (as the name of its secret), and the models use it by name: `anthropic`, `openrouter`.
  A model has its maker's own name, such as `z-ai/glm-5.4`. `custom_llm_provider: anthropic` is only the format of the messages. Do not use `openrouter/` as a prefix: LiteLLM then changes the
  format and loses the marks for the cache. Until this change LiteLLM wrote `anthropic/z-ai/glm-5.4`; stored lines keep that, and `modelName` in `src/runner/gateway.ts` shows both as one model.
  LiteLLM lets a request name another credential (`litellm_credential_name`), and a wrong one blocked the model for every run for some seconds. `infra/charged.py` takes that field out.
- **After an update of LiteLLM** run `npm run test:live`: `infra/charged.py` uses its hooks for custom code, and the last live test checks price, provider, and that an agent cannot forge them.
- **Engine:** only `src/engine/store.ts` changed (a table and four methods). No workflow step changed, so `ENGINE_VERSION` stays the same.

## Messages, 30 December

Enrike chose Slack. Three messages: a run waits for you, failed, or finished. A run that a person stopped is not told.

- **`src/messages/`:** `messages.ts` reads the log and sends, `slack.ts` is the only code that knows Slack. No new dependency. It runs in the engine's process, next to the
  workflows and never inside one, so Slack being away cannot hold up a run and `ENGINE_VERSION` stays the same. The engine's lock keeps a second sender away.
- **Never twice:** the table `factory.messages` gets a line before sending. If the result is missing afterwards, because of a crash or a lost answer, the channel is searched for the
  message's key, which is in its metadata. Only when Slack shows the whole time since then without it, it is sent. That is why the app may read the channel.
- **Not sent any more:** questions that were answered in the meantime, and ends older than a day.
- **What leaves the factory:** title, product, cost, links. Never a reason, a remark or evidence: they can hold code or say how a hidden test works.
- **Not Socket Mode**, which the first idea had: it is only needed to receive something from Slack, and approving stays on the page.
- **Settings:** `SLACK_BOT_TOKEN` and `SLACK_CHANNEL` in the vault. `up` tries them and only warns.
- **Tested** with a pretend Slack in `test/messages.test.ts`: kills before sending, between sending and writing down, and after; Slack away; an answer lost on the way.
- **Real Slack:** `messages --test` from Enrike's Mac, with the server's vault, sent a message and found it again on 30 December. The channel is private, `software-factory` in Layerfort.
- **Not done yet:** on the server, and with a real run on linkding.

## Requirements and hidden tests, 30 December

Task 3 of the plan. On the server since 30 December, with one real run.

- **One artifact, one approval.** The stage `define` makes `requirements`: goal, measure, requirements and the hidden tests. The hash that a person approves covers
  all of it. `src/quality/requirements.mjs` checks it (`requirements-valid`), and its `openPart` is a list of what others may see, so a new field stays hidden until
  somebody adds it there.
- **Where the hidden part goes:** to the analyst, to the person, and to the check `hidden-tests` through `GateInput.requirements`. `open()` in `engine.ts` removes it for
  every other agent and check. A gate's `detail` goes to agents, `remarks` and `evidence` only to people, so nothing hidden may ever be put in `detail`.
  Hints and failures at `define` never become lessons. **Messages to other places must not carry `remarks` of this check.**
- **`src/runner/hidden.ts`** starts the product with `start` from the product file, in a sandbox with no way out, and sends the requests from inside it. What
  is expected stays in the engine. The sandbox belongs to the queue (`IN_SANDBOX`).
- **The engine's version stays `engine-3`**, because the order of steps in existing pipelines is the same and a run
  that is going keeps its own definition, without `define`.
- **linkding** starts with the users anna, ben and admin and made-up tokens. A run there now has three approvals: requirements, plan, change.
- **Proved** with real sandboxes, the gateway, Claude Code and a pretend model (`test:live`): a fault that the product's own tests miss was stopped, the builder repaired it from
  the open sentence alone, and no call of any other agent and no commit held a hidden test. The guided run (`test/live/guided.test.ts`) goes from requirements to a merged pull request on the pretend GitHub.
  With linkding's real code: today's version fails two of three tests, a right change passes all, a change that lets one user rename another's tag is stopped, and
  one that cannot start is reported with the reason. That was done without the step that installs new packages.
- **First real run**, 30 December: `run-8451bda6`, "Let me include my notes in the RSS feeds", merged as linkding pull request 10, $1.14. The model wrote 6 requirements and
  9 hidden tests; 8 failed on the version of that day, and all 9 passed on the first build, in gVisor. Strings that were only in the hidden tests were searched for in the
  logs of the planner, builder and reviewer, in the later events and in the pull request, and found in none. The prompts themselves are not in the logs, so for them only `test:live` is proof.
- **Found and repaired:** the first attempt went back because `body_contains` and `body_lacks` took one text and the model wrote lists. Both are accepted now.
- **A kept value stays what it was**, repaired on 31 December. The first run that began with research, `run-da483f60`, had two of nine hidden tests fail with `results.0.id is 7, expected "7"`: every
  `{{name}}` became text. Now a JSON value that is only `{{name}}` keeps its type, in what is expected and in what is sent. Paths, headers, forms and the text of a page are text. A kept value
  is never read as a check such as `{"exists": true}`, because it came from the product.
- **Accepting a failure no longer skips the review**, changed on 31 December after `run-3be97d34`. A check that did not look because of other failures (`skipped` with `pass: false`) keeps their names in
  `skipped_for`. After `override` it runs on the same version, in a round of its own (`held` in `produce`). `gates.finished` of that round has all results, and names in `ran` what really ran and in `accepted` what
  counts no more. What it finds takes the normal way, with new repair rounds, and a new version is tested in full. The builder hears only of the new finding.
- **`ENGINE_VERSION` stays `engine-3`:** the new steps come only when the log has `skipped_for`, which older runs do not have, so those replay as before. Tried with a run of the old engine at the question and
  after the answer. Such a run still skips the review if its question was asked before the update. Do not go back to the older engine while a run is in or after such a round: it does not know these steps.
  Proved with real sandboxes and a pretend model (`test:live`), with kills around the acceptance and one payment. Not yet with a real model.
- **A person without a value**, 31 December: linkding's `about` named the administrator, but there was no `admin_password`, so the analyst wrote tests with an unknown value. It is there now, and `validate` warns
  about such a gap for every product (`warningsOf` in `definition.ts`). It reads names only; the README says what it cannot notice. `ENGINE_VERSION` stays, because no workflow step changed.
- **Not proved:** a real model's hidden test stopping a real builder's fault. The first real change had none.
- **Limits:** one component, HTTP only, no browser. The success measure is written and approved but not measured (task 13). A product that behaves differently when
  it notices a test is not detected.

## Reviews that are cut off, 31 December

In two of the four larger linkding changes the reviewer used up its $1, and all it had found was thrown away. No limit was raised.

- **The reviewer saves as it goes** (`reviewPrompt`): the most harmful files first, `/task/out/result.json` again after each file and finding, with `read` and `finished`. It is told its budget and its minutes.
- **When it is cut off**, `follow` in `runner.ts` takes what it saved and writes `cut` into it itself. The findings are proved as always, and a proven problem stops the work.
- **Whole or not:** `openOf` in `review.ts`. A review counts only if it was not cut off, says `finished: true`, and names every changed file of the patch as read. Everything else is the warning "The independent
  review is not finished", with the files that were not read, also in the box with the approve button. What it read is its own word: nobody checks that.
- **To the builder** goes only the proven problem, as before. That the review stopped early stands in `remarks`, which agents never get.
- **Whose limit it was:** the page says "the reviewer used up its own budget of $1". Each attempt of each role has its own key and limit, and the builder's money does not count there. If nothing usable was saved, it says
  "The independent review brought no result: it was started, but …". "Did not happen" stays for a reviewer that is away, and older logs count as before.
- **Nothing is paid twice:** an unfinished review is remembered as not done (`failed` in `review-…`), so the next attempt with the same change asks again, as it did after a failure. After a crash, the same key gives the same answer.
- **`ENGINE_VERSION` stays `engine-3`:** no file in `src/engine/` changed. A review that was going during the update has no `finished`, so it shows as not finished.
- **Not proved:** that a real model keeps to the order, saves early and names the files. A model that forgets a file causes a warning although it read everything.

## Faults, stopping a run, and shorter reviews, 1 January

Built on the local branch `run-control`, with pretend agents, models and sandboxes only.

**Faults of the factory** are no longer faults of the change.

- **What counts:** a sandbox that does not start or is lost, a gateway that is away, a check that breaks by itself. `Fault` and the field `fault` of an `AgentError` in `types.ts` say so, and the place that knows it sets it.
- **Before anything was paid** the work waits, without a place or money held. After three tries and ten minutes a person is asked. What happens to an attempt that had begun stands below, under "Broken hidden tests, and no lost money". A paid attempt is repeated with the same notes for the builder, and after the second one a person is asked.
  Neither uses a repair round, and the builder never reads about it. A check that stays broken is still "could not check", never a pass.
- **A review is different:** it only warns, so after the same wait the run goes on with the warning that nobody reviewed the change.

**Stopping a run** works at any time: on the run's page, or `factory stop RUN --by NAME`.

- **One event, `stop.asked`, written once** (`askStop` in `store.ts`). The engine looks for it in the steps that exist already: before money is set aside, before an agent starts, every few seconds while one works, between checks, and before an effect.
- **An agent** is ended like one that used up its time: conversation saved, cost counted, key deleted, sandbox closed. `HALT` in `runner.ts` ends the processes. Never run it outside a sandbox: it ends every `timeout` it finds.
- **Work that has begun is never cancelled in DBOS**, because its clean-up would be skipped. Only work that waits for a place is.
- **What landed stays** and is named on the page. Nothing is taken back on GitHub.
- While a run only waits for GitHub, it can take two minutes until it notices. Packages that are being installed when the engine is killed leave a sandbox without a key, which closes after 20 minutes at most.

**Shorter reviews** (`depth.ts`, `reviewCheck` in `review.ts`). Files that stayed unread can have a second round: see "A second round for a review".

- **Memory:** `attempts/reviews-…` holds, for a run and component, a hash of each file's part of the patch, whether it was read, the proven problems and the remarks. It only saves work. Another request, task, role or start of the stage empties it.
  `reading-…` holds what one reviewer was told, so that the same reviewer gets the same words after a crash.
- **Old proofs first:** `prove(…, "old")` runs the test of the earlier version, its control, and the test again. Still failing: the work goes back and no reviewer is asked. Not working: a remark. What a person accepted (`accepted_at`) is not tried again.
  Proofs that passed are kept, so a mistake that comes back later in the run is noticed.
- **To read:** what is new, changed or unread, and deep files again after every change. `openOf` counts only deep and normal files of that list. Remarks about files that are not read again are carried over.
- **If everything was read but the review was cut off**, the next one reads all of it again. Otherwise an empty list would turn an unfinished review into a pass.
- **Depth goes by name only.** A file with a dangerous content and a harmless name is "normal", so it is still read. Code with the name of a generated file, such as `x.min.js`, is not read by anybody, and the page names it. `review.deep` in the product file changes that.
- **`review-bench` reads everything**, as before. But the words to the reviewer changed, so the next comparison pays for every answer again.

**`ENGINE_VERSION` stays `engine-3`:** no step was added or moved. `test/replay.test.ts` goes on with a log that the engine before this change wrote (`test/fixtures/engine-3.json.gz`), also for a run that is then stopped.

**Proved on 1 January** with real sandboxes, the real gateway, Claude Code and a pretend model (`test:live`):

- **Stopping:** an agent and a reviewer that work are ended inside their sandbox, also when the engine was away at that moment. The key is deleted, the sandbox closed, and the cost is the same as in the gateway. The first took 14 seconds.
- **Faults:** the sandbox service away before an agent starts, a sandbox lost under an agent, and one lost under the tests. No repair round was used, the builder got the same notes, and nobody was asked.
- **Shorter reviews:** an old proof that still fails sends the work back without a reviewer. After the repair the next reviewer is told to read only the repaired file.

**Two faults that only the live test found:**

- LiteLLM's `/key/info` also answers for deleted keys. An attempt whose sandbox did not start was tried again under the same name and got its dead key, so a port that was taken cost the whole review. `open` in `litellm.ts` now makes such a key again, but never one that has paid for a call.
- Closing a sandbox that the service was already cleaning up threw an error of its own and hid the real reason (`isGone` in `sandbox.ts`).

**Good to know:** a sandbox whose port is taken does not start (`Egress sidecar container failed to start`). The same attempt then waits and tries again. If a sandbox disappears while it starts, OpenSandbox is only given up after 120 seconds.
If somebody removes a sandbox's container by hand, its container `sandbox-egress-…` can stay.

**Not proved:** anything of this with a real model: whether a real reviewer keeps to the shorter list and opens the files around it, and how much money that saves. Nothing of it ran in the cluster with gVisor, and old proofs ran only in the demo product, not in linkding's own image.
A real sandbox that ran out of memory was not tried, only one that was ended from outside. That a person is asked when trouble lasts is proved only with pretend sandboxes and a shorter time than ten minutes. Stopping in the middle of an installation of packages has no test. The stop button was pressed once on the real page, with a pretend agent at work.

### Broken hidden tests, and no lost money, 1 January 2027

Built after main with pull request 39 was merged into `run-control`, with pretend agents, gateways and sandboxes only.

**A hidden test that cannot work goes back to the analyst** before a person approves it.

- **`new_from`** is required for each test: the number of the first step that needs what was asked for, or null. A step that fails before that one is broken preparation, such as an account that the test cannot make.
  `today()` in `accept.mjs` decides this and `repair()` in `hidden.ts` writes the words to the analyst. It uses the same repair rounds as before.
- After the build a failed test says whether its step needed anything new. Only the person reads that, never the builder.

**What an attempt cost is not lost any more.** A restart had written $0 for an attempt that cost $0.39.

- **The last try ends the attempt.** `Agent.end`, in `runner.ts`, closes the sandbox, deletes the key and reads the cost, with the same code as a stop (`settle`). Only then a person is asked, and "try again" starts a new attempt with the same notes and no repair round.
  An attempt that never began goes on under its old name, as before. So do questions of runs that were waiting when this was put live.
- **`cost_unknown`** in the log: the gateway did not answer even then. The page says that the cost is not known yet until the calls were read again. Then it takes the cost from them.
- **A lost sandbox** (`lost` in `runner.ts`): with at least half of its money left, the same attempt does its work again. With less, it ends as a paid fault, and the next attempt has a full budget. One that lost a sandbox and then uses up its money is a paid fault too. After two in a row a person is asked.
  A reviewer always goes on with its rest. A sandbox that only does not answer is looked for again and not given up at once.
- **Ended from outside:** code 143, or 137 more than ten seconds before its time was up, is a lost sandbox. `/task/exit` now also holds the seconds.
- **Limits take the higher number** of the log and `factory.calls`, run by run (`spent`, `money` and `trialSoFar` in `store.ts`), and so does the page. Both are LiteLLM's price of calls that were answered. In the month, a run with work that goes on counts only with its log, because its money is set aside. Requests are no run, and `factory.sorts` counts them as before.
- **`ENGINE_VERSION` stays `engine-3`:** no step was added or moved.

**Good to know:**

- The calls are copied about once a minute. An attempt that ends with `cost_unknown` can be missing in a limit for that long.
- If the gateway is away at the end, the key stays. Its sandbox is closed, and it ends by itself an hour after the longest time of its agent. If the service of the sandboxes is away at the end, the sandbox stays until its time is over, with a key that does not work any more.
- A call at midnight on the last of a month can count in one month and its attempt in the next.
- After a stop, the run waits without a limit as long as GitHub cannot say whether a deployment was asked for. It must not guess.
- The gateway's own total for a month also holds work that is no run, such as a comparison of models. The page shows the higher of both totals, because each has a limit that stops work.

**Not proved:** nothing of this ran with a real model, so whether a real analyst fills `new_from` well is not known. With real sandboxes and the real gateway, see "The live test, 1 January 2027".

### Together with live faults and Cloudflare's login, 1 January 2027

Main with the pull requests 42 and 47 was merged into `run-control`. "Fault" has two meanings now: `Fault` in `types.ts` is a fault of the factory, and `src/faults/` is about faults of the live product. The tests are `test/factory-faults.test.ts` and `test/faults.test.ts`.

- **`repeats-fault` and `fault-gone`:** a sandbox that is lost there is the factory's fault. The engine waits and tries the same version again, and no agent hears of it. `runTest` in `proof.ts` is used by the reviewer too, so this rule and the time limit inside the sandbox are only there.
- **`orNull`** in `sandbox.ts` is for reading a file of an agent that may be unusable. A lost sandbox passes through it. Before, a lost sandbox looked like a test that the agent had not written.
- **A person is asked, and no agent,** when the main branch itself cannot be prepared (setup or packages), when "proof" is missing in the product file, and when there is no approved test. With a change in place, a failed setup still goes to the builder.
- **Stopping:** both checks close their sandbox. A repair that the factory started by itself is stopped like any other run. Its fault is open again, and only a person starts the next try. Another fault of the product may start its own run then, if `starts: factory` is set.
  If the repair was merged before the stop, the fault counts as merged.
- **Limits:** a run that started by itself uses the same queue and the same monthly limits. Without room it asks before its first agent works.
- **Cloudflare's login:** the stop button needs the same pass and the same page as an answer.
- **Nothing to fit** for `new_from`: a repair has no requirements, and the two pull requests bring no other code that reads hidden tests.
- **`ENGINE_VERSION` stays `engine-3`:** no step was added or moved.

**Proved on 1 January 2027** with pretend agents and folders instead of sandboxes: all ordinary tests passed, 442 with both kill tests. The engine was killed at 203 points and 63 random moments. A repair was also killed around every step of its work, and its cost was whole and counted once.

**Known limit, as on main:** the watcher cannot tell a live product that is down from a network of the factory that is down. It needs three misses in a row and starts no run because of it.

### The live test, 1 January 2027

`npm run test:live` on `5ec895d`, with real sandboxes, the gateway, Claude Code and a pretend model, one mode after the other, 39 minutes each.

- **With the vault:** 44 of 44. **With `FACTORY_VAULT=file`:** 38 of 44. The 38 in `live.test.ts` passed. The 6 in `public.test.ts` failed together in their setup, and passed after the repair below. The full file mode was not run a second time, because only that setup changed.
- **The new test:** the sandbox was removed while the gateway and the engine were away. The same attempt went on, nobody was asked, and its cost was the same in the log and in the gateway. **The changed test:** a sandbox lost under an agent and one lost under the tests used no repair round.
- **Found:** `public.test.ts` lets Docker choose two ports, from those that the system also gives to its own connections. One was taken. The setup now tries the next ones, ten times at most, and only for this error. Tried with three ports taken on purpose: 6 failed before, 6 passed after.
- **Good to know:** a sandbox whose container is removed from outside leaves a container `sandbox-egress-…` and a volume `opensandbox-runtime-…`, because OpenSandbox cannot find it any more. The product does not clean them up. The two tests that do this remove them since 2 January (`lose` in `live.test.ts`), also when they fail.

**Main with pull requests 49 and 50** was taken in after that. Nothing in `src/engine/` or `src/runner/` changed through it, so the live test was not run again. `ENGINE_VERSION` stays `engine-3`.

- **One clash:** the pretend analyst in `test/bootstrap.test.ts` did not give `new_from`, so its requirements came back. It gives it now, and the local check in `test/github/local.ts` sends back a broken hidden test, as `src/runner/hidden.ts` does.
- **Ordinary tests:** 454 of 456 passed at first, and the two of `bootstrap.test.ts` after this repair. The engine was killed at 203 points and 47 random moments. Typecheck, validate and the build of the page passed.

**Runs that main left paused in the design stage go on**, on 1 January with the engine of main at `2dee261` and a pretend agent. `test/fixtures/engine-3-design.json.gz` holds six: a design that waits for approval (also after it was sent back, and after an attempt written down with $0), the plan after it, and the question after broken attempts or a broken check.
`test/replay.test.ts` ends all six with an approval or "retry" and with the stop button, the two questions also with the answer "stop", and kills the engine in between. Once, by hand, both engines took over the same database of main and wrote the same events, except for the fingerprints of saved test results; pauses older than a day only got their reminder. No engine code had to change.
Not proved: a run that is in the middle of a design, with a real sandbox, when the engine is replaced.

**Not proved:** a real model, the cluster with gVisor, and `bootstrap` with a real sandbox.

### A second round for a review, 1 January 2027

Enrike approved it: if files are left after a review's first budget, a second round reads only those, so one review can cost the budget twice. The limits per run and month stay. `rest: true` at a gate with `check: review`.
It is on in `linkding/` (change and repair) and `examples/new-product/`. `demo/` stays without it, because the live tests count its reviewers.

- **When** (`reviewCheck` in `review.ts`): the first reviewer was cut off by its own money or time, saved something usable, and deep or normal files are left by its own word. Not after a stop or a fault, and not when a proven problem sends the change back. Never a third round.
- **How:** the same role with the key `<review>/rest` (`restOf` in `label.ts`), so a sandbox, a gateway key and a budget of its own. It gets titles and places of the first findings, quoted as information, and the whole patch.
  `attempts/rest-…` is written before it begins and holds its list and the first verdicts. So after a crash the first round is neither paid nor proved again. Without the option no prompt and no stored definition changes.
- **Together:** both lists of read files count, a repeat (same title and place) is there once, and the gate has one result with both costs. `ledger.ts` puts the calls of both keys into one attempt.
- **Money** (`setAside` in `engine.ts`, inside the old step "reserve", so `ENGINE_VERSION` stays `engine-3`): both budgets are set aside before the review. If the month has no room for both, one is set aside and there is one round; the page says why. It never asks or waits for the second one.
- **The limit of a run** never held a review back; it only stops the next attempt of an agent. The second round is treated like such an attempt: it is allowed if the run is still below its limit after the first round's full budget. This is decided once, before the review (`alone` in `work.started`).
  So a run can pass its limit by part of a second round, as it can by part of an attempt. With a limit of $2 and a reviewer of $1, as in `linkding/`, there is a second round only if the run cost less than $1 before the review. After two rounds the question about the budget comes sooner if a repair is needed.
- **After a fault in the middle of the second round** its money is set aside again. If the month has no room any more, the round is ended, and what it saved counts.
- **Proved** with the real runner, the real review and the real engine, and with pretend sandboxes, gateway and agents (`test/rest.test.ts`): kills at every point of both rounds, a stop, a lost sandbox, and no room. Once, by hand, the engine of `1f02a85` was killed at four points of an unfinished review, and this one went on without paying again.
- **Ordinary tests,** again after the live test on 2 January: 482 of 482, and the 25 for pull requests on their own. The engine was killed at 203 points and 61 random moments. Typecheck, validate and the build of the page passed.
- **Live test on 2 January** (`test:live`, real sandboxes, gateway and Claude Code, pretend model), 40 minutes for each mode. With `FACTORY_VAULT=file`: 45 of 45. With the vault: 44 of 45, and the new test passed alone after its repair; the full vault mode was not run again.
  Each round had a sandbox and a gateway key of its own, the second one read only the file that was left, and what both keys paid at the gateway is the cost in the log.
- **Only the new test was wrong, not the product.** It looked for "rest" anywhere in a path, and the run has that name itself. It also asked the pretend model for the key, but the gateway puts the real key in place of the attempt's, so the model sees the same one from everybody. Ask the gateway (`spent` in `litellm.ts`).
- **Main with pull requests 54 and 56** was taken in on 2 January, without a clash. Their new stage `survey` has only the check `map-tried` and no reviewer, so `rest` is refused there. A mapped Kept would use `linkding/stages/build.yaml`, so its reviews could have a second round too.
  What came with them reaches reviews in two places, which both rounds use: how packages are collected (`packages.ts`) and how "no test ran" is noticed (`ranNothing`).
  Ordinary tests: 493 of 493, and the 25 for pull requests on their own. The engine was killed at 203 points and 56 random moments. Typecheck, validate and the build of the page passed.
  **Live test on the merged branch,** with the vault, all of `test:live`: 45 of 45 in 40 minutes. With `FACTORY_VAULT=file` only the tests around reviews ran again, also the one with two rounds: 5 of 5, one of them in a second run for the reason below.
  A test picked by its name may need an engine that an earlier one started. Alone, "a second agent stops the work…" stays "queued" until its time is up. Run it together with "an idea becomes a tested commit…".
- **`/tmp` on the server can run out of file entries** (about a million) while it still has space, because tests leave their folders there. Then everything fails with "No space left on device"; `df -i /tmp` shows it. It happened on 2 January. Set `TMPDIR` to a folder of your own on the disk, and empty it afterwards.
- **Not proved:** a real model, and the cluster with gVisor. How often a second round finishes the review, and what it costs on average, is not known.

## The new page, 30 December

Live since 30 December. On 31 December Enrike decided to use only this page, so the one before it was removed.

- **Where:** `ui/` is a React page with its own packages, built with Vite. `src/web/server.ts` serves `ui/dist` at `/`, behind the login. Without a build, `/` says
  to run `npm run page`. The container image builds it by itself.
- **Data:** `src/web/live.ts` turns the log, the factory files and the copied costs into `Live` in `ui/src/types.ts`. `/data` is everything in short form, `/data/runs/ID`
  one run in full, `/data/runs/ID/calls` its model calls, `/data/runs/ID/evidence/HASH` a saved file, `/data/costs/MONTH` a month run by run, and `/data/costs/MONTH/other` the calls outside of runs.
- **Answers and new runs** go to `/runs` and `/runs/ID/decide`. An answer names the question and the version that was on the screen. If another version arrives while
  somebody reads, the buttons wait until the person looked. Next to an approval stand only the changes that it covers.
- **What changed since the version before** stands above the full change (`since` in `Change`). An empty list means that only the starting point moved.
- **Saved files** open only if the log names them, and the page says when a file is not the one that was saved.
- **Links in messages** stay `/runs/ID`, which leads to `/#ID`: what stands behind a "#" can get lost at a sign-in. The old addresses of costs, evidence and new runs lead on too.
- **Real or made up:** the server adds `data-factory` to the page. With it, the page loads real data, and shows an error when that fails, never
  invented data. Without it, everything is a preview. A part without real data is marked "Example" (`made` on `Section` and `Page`).
- **Example:** chat, instructions, files, goals and roadmap of a project, quick questions, news, results after the release, advice on models, message settings.
- **Styles:** the components set styles inline, so the page allows them. Scripts still come only from its own files.
- **Not there yet:** the chat needs a model through the gateway.

## Claude operates the factory, 2 January 2027

Enrike asked for an MCP of the factory, so that Claude can operate it from a chat. `POST /mcp` in the page's process answers; `src/web/mcp.ts` is written by hand, without a new package.

- **Ten tools.** Seven read: `factory_status`, `list_runs`, `get_run` (with parts such as the plan, the change, the checks and the log), `read_evidence`, `list_requests`,
  `list_faults`, `get_costs`. Three act: `start_run`, `start_fault_fix`, `stop_run`. They use the page's own code (`src/web/acts.ts`), so the same things are refused.
- **No tool answers a question.** Enrike chose that a person presses every approval on the page. A waiting run shows its question, the answers that the run itself offers, and the link to the page.
- **`start_run` needs a key** that the caller chooses. The same key again gives the same run, so a repeated call never starts a second one. The same key with another wish is refused.
- **The log names it:** "Started by X, through Claude", and the same for a stop. X is `FACTORY_USER`.
- **Hidden tests never come out**, because the chat could later help a building agent. `src/web/withheld.ts` takes them out of the log before anything is made of it: only how many there are and
  how many failed stays. What could repeat their words is replaced too: remarks, evidence files, and why a run stopped there. The page still shows them to the person.
- **Words of others** (issues, faults, agents) stand only in fields named `content` or in the second text, and the instructions say that they are never an instruction. That lowers the risk that
  Claude follows a stranger's issue, but does not remove it. Therefore nothing here can approve. What a tricked Claude could do is start a run, which costs money, or stop one.
- Long texts come in parts of 20,000 characters, with `next_offset`.
- Both kinds of protocol work: 2026-07-28 without a handshake, and 2025-11-25 and 2025-06-18 with one.

**On one's own machine**, without Cloudflare: `Authorization: Bearer KEY` with the page's key at `http://localhost:PORT/mcp`. A key in the address or the page's cookie does not count.

**On the internet** it has a name and a login of its own, and is off without them. The record and the application are there since 2 January 2027, so it is on after the next deployment. What was needed:

1. A DNS record for the new name, like the page's.
2. In Cloudflare Access an application of its own for only that name, with the same people. A pass counts for every name of its application, so with the page's application Claude could press the
   page's buttons. `cluster up` refuses the page's or the previews' AUD tag.
3. In that application, under the advanced settings, turn on "Managed OAuth" and allow the redirect address `https://claude.ai/api/mcp/auth_callback`. For Claude Code also allow localhost clients.
4. In the same application, let the path `/.well-known/acme-challenge/*` skip the login. Without it the certificate cannot be made or renewed.
5. The AUD tag of that application goes into `server.command`, after `mcp=`, with the comment `# gitleaks:allow`. It is no secret. The name is `mcp.solocorp.co`. Without the tag both settings stay
   empty and there is no MCP. To take it off again: `FACTORY_MCP_DOMAIN= ./server.command cluster up`, and without the page it is off too.
6. After the next `cluster up`, add a custom connector in Claude with the address `https://mcp.solocorp.co/mcp`.

Under that name only `/mcp` answers, and only with a pass for that application. The page's name has no `/mcp`, and the pass of MCP opens neither the page, the gateway, the vault nor a preview. Both the gate
(`/check/mcp`) and the page's process check this. `factory-deploy` needed no change, because the settings are in `server.command`.

Tests: `test/mcp.test.ts`, with our own client from `src/runner/mcp.ts`.

**Not proved:** a real connection from Claude. Cloudflare says that a pass from Managed OAuth looks like one from the browser, but not that its type is "app" and its audience the AUD tag; if
not, every call is refused (401). It is also not known whether Claude sends an `Origin`; a foreign one is refused (403). The real Caddy accepts its settings, but nothing of it ran in the cluster.

## Previews, 31 December

A change that waits for approval runs, so that Enrike can open it first. How to use it is in the README, "Opening a change before you approve it".

- **Nothing in the engine changed**, so `ENGINE_VERSION` is still engine-3 and open runs go on. `src/previews/loop.ts` runs next to the engine, like the messages. Every two seconds it
  compares the open approvals in the log with the table `factory.previews`. That is all a restart needs: what is ready stays, what was starting starts again, leftovers are closed.
- **Labels:** a preview's sandbox has a label that begins with `p-` and the mark `preview: "yes"`. Cleaning up looks only at that mark, so it cannot touch an attempt.
- **Two places, outside the queue** (`PLACES`). A sandbox can take 4 GB, as much as an agent's, so more would need a look at the server's memory first.
- **The way in** is Cloudflare Access, Caddy, `gate`, the pod `previews` (`src/previews/proxy.ts`), then the sandbox. The proxy reads no database and has no key of a service. The engine tells
  it what is open, with a key that is good only for this. If the engine is silent for two minutes, nobody gets in.
- **The last step** goes straight to the sandbox's pod. OpenSandbox copies the metadata of a sandbox to its pod as labels, so two network policies let only `previews` reach only
  sandboxes with `preview: "yes"`, on the products' ports. OpenSandbox's own proxy, which needs its key, is not used.
- **The gate knows two applications.** Caddy keeps the visitor's `?x=1` on the path it asks the gate with. The gate compared the whole address at first, so a pass for the page opened a preview.
  The test with the real Caddy found it. Now only the path counts, and an unknown path is refused.
- **Certificate:** one origin certificate from a file. One for each name would write every address into public lists, and a wildcard from Let's Encrypt needs a plugin for Caddy.
- **The address** is a UUID directly under a domain only for previews. Enrike chose the domain on 31 December, and it is already at Cloudflare. `publicNames` refuses a name whose last two words are
  those of another name of the factory. That is stricter than needed under an ending like `co.uk`, and never looser.
- **A second fence**, in case the names ever get closer: the gate refuses a request to the page, the gateway or the vault whose `Origin` is another page, as the page did for each POST before.
  Over https the page's cookie is now `__Host-factory_…`, which no other name can set. The old name still counts, so nobody has to log in again.
- **What stays possible:** a script in a preview can set cookies for the whole preview domain, so it can disturb the login of other previews until you delete the cookies. It can also show a false login
  page. Look at the address before you type a password.
- **Settings:** `server.command` reads `preview.env` next to the keys, so the domain and the audience do not have to be in the public repository.
- **Two factories on one Docker** saw each other's sandboxes. With `FACTORY_STACK` set, a sandbox now carries that name, and only its own factory finds or closes it. The cluster sets none, so nothing
  changes there. The live test counts only its own, and `FACTORY_TEST_STACK=x FACTORY_TEST_PORTS=10` gives it names and ports of its own, so two can run at once.
- Tests: `test/previews.test.ts`, `test/public.test.ts`, and in `npm run test:live` one with a real sandbox and one with the real Caddy.

Tried on 31 December as `dev`, with Docker, the real page, loop, proxy and sandbox and a browser. The run's log was written by hand, so no model was used. The real change "Name the export
buttons" of linkding opened from the button on the page in under 20 seconds. Signing in, adding a bookmark and the changed buttons worked. After the decision the same address said "This preview is
closed", and the sandbox was gone. Inside there was no internet and no key, and linkding answered on the sandbox's own address, which a cluster needs.

- **Found and fixed:** linkding makes its scripts and styles with npm, and Git does not hold them. Without them the form for a new bookmark ended with an error. The image `factory/linkding:3` now has
  linkding's own locked npm packages, and `FOR_BROWSER` in its product file builds the files. Only previews set it, so hidden tests start linkding as before. A change that needs another npm package
  has a preview that fails and says so, until the image is made again.
- An open tab of linkding asks for news all the time, and that counts as a visit. So the preview then closes after a day, not after an hour.

Together with the research stage, the live test passed on 31 December in both modes, vault and `FACTORY_VAULT=file`, all 18 in each, run side by side. A question of research has no preview, and
one that cannot be read does not hold up the previews of other runs.

**Not proved:** anything in the cluster. That means gVisor, the network policies, the label on a real pod, the pod `previews`, the certificate in the proxy's pod, and Cloudflare with a real domain.
`dev` cannot reach the cluster. After the first deployment, check that the page's own pods and a plain sandbox cannot reach a preview, and that a pass for the page does not open one.

**Needed from Enrike before it can be on:** the four things in the README and the three files, on the server in root's folder with the keys. Deploy only there: `cluster up` from a computer without the
files turns previews off. Without them a merge changes nothing that is visible, only linkding's image is built anew and the engine restarts once.

## Research, 31 December

The path `discover` in `linkding/`: `research`, then `define` and the rest. How to use it is in the README under "Research: what to do next".

- **Files:** `src/quality/problems.mjs` (the shape), `src/runner/research.ts` (the check `sources`), `infra/reading.py` (the limit in the gateway), `src/runner/mcp.ts` (one small MCP client),
  `ui/src/screens/problems.tsx` (the page). `linkding/` has the stage, the role and `tools.yaml`.
- **Read only, in four places:** GitHub's own address `/mcp/x/issues/readonly`, a token without permissions, the approved list of three tools, and the key of the attempt.
- **Which repositories:** GitHub's server would read any public one. So `limit: repositories` in `tools.yaml` makes the gateway look at every call. Another owner or repository, a search with `repo:`,
  `org:`, `user:`, `owner:` or `enterprise:`, and an unknown method are refused. A key without the list is refused too.
  GitHub's server takes quotes out of a search and puts `repo:` in front of it (read in its source code on 31 December). So the words are checked without quotes too, and "or" is refused, because it could mean "or anywhere".
- **Other agents have no tools at all.** A key without tools gets LiteLLM's own marker `no-mcp-servers`. Without it LiteLLM treats an empty list as "no limit". A test tries four ways in with a builder's key.
- **The check costs one small request for each source** (for a comment, one for each hundred comments before it), with its own key that can only read issues and ends after ten minutes. An unreachable GitHub means "could not check", never passed.
- **A closed issue** does not fail. It is a remark, because the original may have solved what our copy still has.
- **The chosen problem** reaches only the analyst in `define`, quoted line by line and marked as the words of strangers. Agents after that see what you approved in `define`.
- **`ENGINE_VERSION` did not change:** `pick` is a new answer to a question that existed. No older run has it.

Known limits:

- Not yet run with GitHub's real server or a real model. The tool texts are not approved, because that needs the token.
- Nothing judges whether a quote supports its claim. A person does. A cheap model could give a hint later.
- Nothing judges whether search words say too much about the code. The gateway limits only their length.

### Web search with Exa

Enrike chose "GitHub now, Exa web search second" on 31 December. It is built, off by default, and off for linkding. How to turn it on is in the README.

- **Off means absent.** No product with `web: true`: the server is not in the gateway's configuration and `factory tools` does not ask it. With it, only the key of the research attempt of that product has the two tools.
- **Only pages that a search gave.** `infra/reading.py` remembers the addresses from each search, for each run and stage, and refuses all others, several at once, and long search words. Reason: a page may tell the agent to open an address that contains our code.
- **The check `sources`** opens the page again through the gateway and looks for the quote. It never uses what the agent copied. Exa may answer from its own copy, so this proves what Exa has, not what the page says at this minute.
  A missing page or quote sends the work back. A used-up limit, a timeout or an answer in an unknown form means "could not check".
- **`EXA_API_KEY` is optional** (`optional: true` in `tools.yaml`). Without it no header is sent.

Known limits:

- Never run with the real Exa, only with a pretend server built from its documents. The key as a `Bearer` header and the exact form of the answers must be seen in a first real run.
- Only the first 20,000 characters of a page are read, by the agent and by the check.
- The addresses are in the memory of the gateway. After it restarts, the agent has to search again. A check that runs just after a restart cannot open the page, and sends the work back.

## Design, 31 December

The path `screens` in `linkding/`: `define`, `design`, `plan`, `build`, `ship`, `after-merge`. How to use it is in the README under "Design: see it before it is built".

- **Files:** `src/quality/design.mjs` (the shape, and the design in words), `src/runner/browser.mjs` (all that a browser does), `src/runner/design.ts` (the prototype's files and both checks), `ui/src/screens/design.tsx` (the page).
- **The script is not in the image.** The engine writes `browser.mjs` into each sandbox, so it always fits the engine. The image has only Chromium, playwright-core, axe-core and fonts. The designer and the builder use the same script
  (`/task/look`, `/task/start`), so they see what the check will see.
- **The files of a prototype** are one evidence file, `prototype.json`. The design holds its fingerprint and one for each file, taken after keys were blanked. `prototypeFiles` is the only way to them, and it throws if anything differs.
- **Steps use visible words.** If a name is there several times, the one in the form with the cursor counts. Found with the real linkding: its page has "Login" at the top and on the button, and the first one led nowhere.
- **A click in the prototype must change the address,** because every state must open directly by its own.
- **All states share one database** and run in the listed order, each with a new visitor. Empty states come first, or use another person.
- **`Remark.state`** names the state that a remark is about. The page uses it to show states with a problem first.
- **`ENGINE_VERSION` did not change:** no step changed its order, and no older run has this stage.
- **No screen is looked at with a network:** `prototype`, `design-match` and the preview of a prototype open their sandbox without any host, also if `allow_hosts` or an approved plan names one.
- **Products without a map** are left out of the rules for designs, as of all others. They cannot take the path `screens` before they have one.
- **The page's pictures** come from the log only. One that differs from its fingerprint is not shown.
- **Port 4173** is where a prototype answers in its preview. `previewPorts` in `src/cluster.ts` opens it as soon as the factory has a stage for designs.
- **`examples/`** has a stage `design` with the output `sketch`, which is plain text. Its products have several components, and a real design needs one.
- **Images:** `factory/claude-code:2` has 3.7 GB instead of 2.5 GB, and `factory/linkding:4` is built on it. Debian's Chromium cannot be held at one version, so a new build can bring a newer one.
- **Memory:** building linkding's styles, starting it and taking three pictures needed about 340 MB. A sandbox has 4 GB.
- **Live test:** on 1 January 2027 all 31 tests of `test:live` passed in both modes, vault and `FACTORY_VAULT=file`, with real sandboxes and a pretend model. They ran in parts side by side, each with its own `FACTORY_TEST_STACK`.
  A new one opens a waiting prototype through the real loop, proxy and sandbox, and sees it closed after the decision.

Known limits:

- No run with a real model, and none in gVisor: `dev` cannot start it. Chromium runs there with `--no-sandbox`, as in Docker. The first run in the cluster must show that it starts.
- A product with several components cannot have a design yet. That needs the shared test environment.
- Nothing judges whether a design is good, or whether "manual" was honest. The page shows both to the person who approves.

### Together with releases, 1 January 2027

Main with pull requests 46 and 52 was merged into `run-control`. linkding now has the stage `live` in every path, so stopping and faults matter there. The tests are `test/release-stop.test.ts` and `test/release-faults.test.ts`.

- **Found and repaired:** when GitHub refused a question during a release (a 401, for example), the run ended as failed and its release stayed `deploying`. Nothing else of that component could go live, and nobody was asked.
- **Now it waits.** What the pipeline did is "not known" when GitHub does not answer or refuses. After `minutes` of the product file, three tries and ten minutes, a person gets the question `release unclear`. The change is not taken back because of it, no agent hears of it and no repair round is used.
  "retry" looks at the same version again and deploys nothing. It also stays possible after the stop button.
- **On the way back** the run waits in the same way, and then asks with `rollback failed`.
- **A live test that fails still goes back by itself.** Only what could not be checked does not.
- **After a stop** the log names the version: what is live, or the last one that was proven live. After a release that failed it holds what the product answered when the run ended (`now` in `release.ended`).
- **`ENGINE_VERSION` stays `engine-3`:** the new steps come only after results that an older engine never wrote. Tried once by hand: the engine of main (`d25870a`) began releases, and this one finished them, in eight situations (both questions after a failed first release, going back, a failed way back, a deployment and a way back under way, the approval of the merge, stored data). No old step changed and nothing was deployed twice.

**Proved** with a pretend GitHub, a pretend live product and pretend agents: stop, "retry" and kills before a release is asked for, while it is under way and on the way back. Each try asks for one deployment, whatever is killed. All 482 ordinary tests passed, with the engine killed at 203 points and 58 random moments.

**The live test** ran only for what this merge concerns, because `src/runner/` did not change and the live test puts nothing live: one whole run, the stop button, the sorting of requests and the repair of a live fault, with the vault, and the whole run and the sorting again with `FACTORY_VAULT=file`. All passed, with real sandboxes, the real gateway and a pretend model.
The repair of a live fault must run alone or in the full order. After other chosen tests their engine still runs, and then it hangs until its time is over.

**Not proved:** any release with the real GitHub or the real linkding.

**Good to know:** the part "rest" of the CI has 20 minutes. The three files about releases now run three cases at a time, because together they took almost eight minutes. If "rest" gets too long again, one of them needs a part of its own in the workflow.

## Deploy and rollback, 31 December

The product's own pipeline deploys; the factory asks for it, checks it and goes back. How to use it is in the README, "Putting a change live". How linkding is set up is in `linkding/deploy/README.md`.

- **A stage with `deploys: true`** (`stages/live.yaml`). Its only checks are `live-version` and `live-tests`. The approval of the merge covers it, so it has none of its own. Agents have no part in it.
- **`src/releases/releases.ts`** does the outside work: GitHub deployments, the look at the live address, the hidden tests there. The order and the questions are in `release()` in the engine.
- **`factory.releases`** holds what each run put live: `deploying`, `held`, `undoing`, then `live`, `replaced`, `included`, `rolled_back`, `failed` or `dropped`. Two unique indexes make sure that only one release is
  open and only one is live for a component and an environment. Which version was live before is written down at the beginning, so it does not depend on when somebody looks.
- **Findable after a crash:** the deployment on GitHub carries the engine's key in its payload, and is looked up before one is made. A second one goes out only if that key is not there.
- **It goes back by itself only if** there is a version that the factory itself saw working, and no file under `live.data` changed since. Otherwise a person decides.
- **People see names, not the address that the factory asks.** `live.url` can be inside the cluster. The page links only `live.public_url`, which is optional, and else says that there is no public address yet.
  It never guesses from an address whether people can open it. An error can still name `live.url`, for whoever looks for the cause. linkding has no `public_url` yet.
- **A held release blocks the others** of the same component on purpose: what is live is in doubt. The page shows it under "Services", the other runs name the run they wait for, and Slack says it.
- **Decisions while building it:** if the pipeline fails and the old version still answers, there is no second deployment. A hidden test that a person already accepted as failing does not count live. A hidden test whose secret is
  missing is shown as not tried. If none can run, nothing goes live. If a change that was taken back is still in main, the next release asks before it brings it along.
- **What leaves the factory** holds no result of a hidden test: not the text of the deployment, not Slack. Secrets that a product sends back are hidden in the evidence.
- **`ENGINE_VERSION` is still engine-3**, because a run without such a stage takes the same steps. Proved in three kinds of runs (five services, a failing effect, pull requests with the pretend GitHub): the old and the new
  engine wrote the same steps in the same order, and 44 runs that began in the old engine and were killed at different steps were finished by the new one.
- Tests: `test/releases.test.ts` (every case above, and an engine killed at each risky point with one deployment and one rollback), `test/definition.test.ts`, and `test/deploy.test.ts` for linkding's script and files.

On 1 January, before pull requests 38, 40 and 44 were merged in, `npm test` passed with 221 of 221, and the live test with 28 of 28 in each mode, vault and `FACTORY_VAULT=file`. The live test does not put anything live: it shows that the rest still works.

**linkding, 1 January 2027:** the setup is done, and one deployment of `8d9a0f3db4a5`, asked for with the factory's GitHub app, went through the workflow, SSH and gVisor. All four paths now end with `live`.
The factory did not record that deployment as a release, so its first own release has no version to go back to: if it fails, a person decides between `retry` and `stop`.

**Not proved:** a release by the factory itself, going back, and from which commit GitHub takes a workflow with `on: deployment` when an older commit is deployed.

## Mapping an existing product, 1 January 2027

The path `onboard` in `examples/`: one stage, `survey`, with the output `component_map`. How to use it is in the README under "Add a product that exists already".

- **Files:** `src/engine/survey.ts` (the product file before the map, and who may start what), `src/quality/map.mjs` (the shape), `src/engine/mapped.ts` (the product file made from a map), `src/runner/survey.ts` (the check `map-tried`),
  `src/runner/tally.ts` (how many tests ran), `ui/src/screens/map.tsx` (the page). The surveyor's rules are in `surveyRules` in `src/runner/prompt.ts`.
- **A surveyed product has components too.** The loader makes one of the kind `other` for each repository, so the runner places its code as always. `Product.survey` says that there is no map yet. **A new rule of the loader that asks every product for something must use `mapped`, not `products`**, or nobody can add a product any more.
- **The loader's rules exist once.** `map-valid` writes the product file and lets `loadDefinition` read it, with `given` files in place of a folder. `factory product` does the same with your real folder.
- **A product without a map can have `requests`.** They are read and sorted, but no run starts from them before the map. The made file keeps them. The checks of a map leave them out, because they need a role and a tool of the whole folder.
- **The hosts come from a person.** A map has no field for them, and the surveyor is told so. Otherwise words in a repository could open a way to the network.
- **The commit:** the runner adds `code` to the map, as for problems, and the check reads exactly that commit.
- **No new order of steps and no change of the database,** so `ENGINE_VERSION` stays.
- **Two sandboxes for each component, one after the other,** in the one place that the check has in the queue. A product with many components takes long: each can need up to 25 minutes.
- **Tried by hand on `w95/linkding`, with real sandboxes and no model.** I wrote the map that a good surveyor would give. `map-valid` and `map-tried` pass in 266 seconds: 55 quotes are in the code, 1528 tests pass and 3 fail. Those are the three that need IPv6, which `linkding/products/linkding.yaml` leaves out by hand.
  The first try found a fault of ours: `tally.ts` did not know pytest's "190 subtests passed", and said "could not check".
  With a wrong quote, a forgotten lock file and a missing setting planted in the same map, `map-tried` named all three.
- **What the made file has less than the written one:** `research`, the three tests left out, `preview`, and in `start` the users, their tokens, `LISTEN` and the scripts for a browser. A person adds those. It has more: 45 settings and 3 secrets by name. Image, lint, proof, port, `ready` and `packages` are the same.
- **`test:live` on 1 January, with a pretend model:** 29 of 29 with `FACTORY_VAULT=file`. With OpenBao 28 of 29: the new case asked for the title before the text, but `jsonb` orders keys itself. The test now reads the two fields, and passed alone with OpenBao.
- **Not proved:** no real model has made a map. The cluster was not tried. The commands for lint, proof and start are only read, not run.
- **`test/crash-random.test.ts` needs a quiet machine.** Next to other heavy work it ran out of its 180 seconds once. Alone it passed, with 54 kills.
- **Not yet:** a second map of a product that has one, images that the factory makes itself.

### Repositories with many packages, and tests with a database, 1 January 2027

- **Files:** `src/runner/prefix.ts` takes the output of a workspace apart, `tally.ts` counts each package on its own, `examples/images/` is an image with PostgreSQL. `ranNothing` in `checks.ts` reads the lines without their packages too.
- **How a package ended counts, not only what it said.** pnpm writes `Done` or `Failed`, Turborepo an error line. A package that began and has no count, or whose command failed without a failed test, is `broken`. One that ended well and said nothing is `silent`, and the person reads its name. Turborepo does not say when a task was cut off, so there only the beginning of a known test program without its end shows it.
- **Changed also without a package before the line:** Jest and Vitest files that could not be loaded are `broken` now. Before, "Test Files 1 failed, Tests no tests" looked like no answer, and next to passing tests like nothing at all.
- **`survey.about`** is only in the definition if it was written, so the version of every older factory stays the same. It is not in the made product file.
- **`packages.folder: .`** worked before, with links and programs. Repaired: an installer that changes the lists themselves no longer changes those of the product.
- **Tried with a real OpenSandbox in Docker and no model,** on a made-up workspace with a hand-written map: pnpm with a patched package, a client made in "setup", Turborepo, pgvector, and one package with a broken test file. `map-tried` took 23 seconds: 3 tests pass, the broken file and the silent package are named.
- **Large packages:** 1.1 GB of `node_modules` in two packages, 19,073 files and 307 links. Installing, packing and reading took 49 seconds, the archive has 267 MB, and placing it 12 seconds. The limits are 900 and 300 seconds, and 400 MB for the archive (`LARGE` in `sandbox.ts`).
- **Helpers in product images:** `imageBuild` in `src/local.ts` gives a Dockerfile in `images/` that folder as `factory`, if it has `COPY --from=factory`. `up` and `cluster up` both use it. This works before the map too, under the name of the repository.
- **An image that cannot be made:** for a product with only a survey, `buildImages` warns and goes on. The reason, without secrets, is in `factory.current.no_image`, and starting a map answers with it before there is a run. For a product with components, the deployment stops as before. If the image goes away later, the runner says so before any model is asked.
- **Together with pull request 43:** an image that is not there is a fault of the factory. The run tries three times and for ten minutes, then a person reads the message and answers "retry" or "stop". No repair round is used. Only the first try says that no model was asked: after a lost sandbox the same attempt goes on, and one was.
  The stop button ends a surveyor like any other agent, and `map-tried` between two components. `ENGINE_VERSION` stays `engine-3`: no step was added or moved.
- **Not proved:** no real model has read the new rules or `about`. The image was not tried in gVisor or in the cluster, where sandboxes run in gVisor. That an image is really missing was tried only with a pretend sandbox service.
- **`test:live` on 1 January,** with pull request 43 taken in, on the branch `kept-survey`, which holds all of this: 44 of 44 with the vault and 44 of 44 with `FACTORY_VAULT=file`, side by side in 43 minutes, with real sandboxes and a pretend model. Its mapping test uses a small repository, not a workspace.

## A new product, 1 January 2027

The second half of plan task 10: a product that does not exist yet goes live with one screen. How to use it is in the README under "Start a new product".

- **Files:** `src/new.ts` (the command `factory new`), `starters/web-node/` (`starter.yaml`, the template `product.yaml`, and `files/`, the first code), `examples/new-product/` (a factory folder with the path `bootstrap`).
  The old line `bootstrap` in `examples/factory.yaml` was a sketch and is gone. The path cannot stand there: hidden tests need products with one component, and `shop` has five.
- **Why a starter:** a run needs a commit to start from, and nobody but a person may write workflows. Hidden tests, previews and `live` need a start command, a health path and a path that tells the commit before the first change.
- **Nothing in `src/` knows Node.** A starter for another language is another folder. It uses the words `__ID__`, `__REPOSITORY__`, `__IMAGE__` and `__TITLE__`, and any other word of that form is an error.
- **Names cannot break out of a file:** id and repository hold only letters, digits and `-_./`. The title is free text, so it may stand only in the product file, as a quoted value, and in files that end in `.md`, where HTML and Markdown are made harmless.
- **The loader decides.** The product file is read together with the whole factory folder (`given`) before anything is written. It gets `research` only if the folder has a path that looks for problems.
- **No new engine step and no change of the database.** `src/engine/` is unchanged and `ENGINE_VERSION` stays engine-3.
- **The server files** are the general form of `linkding/deploy/`, with less: the product runs without root and with a root folder that it cannot write, and it reaches no network at all until a person opens it. linkding needs the internet, a new product does not.
- **CI builds the image and starts it** with the same limits as live, before the merge. The first release has no way back, so a broken image must be seen earlier. `/version` comes from the setting `COMMIT`, which the build of the image sets.
- **The example's product file is made by the command.** When the starter changes, make it again: `test/new.test.ts` compares them.

Tried on 1 January:

- `test/new.test.ts`: names and titles that try to break out, no overwriting, nothing left after a failed write, the first code as a running program, and the server files against each other. `test/deploy.test.ts` runs the script of the server with a pretend cluster, for linkding and for a new product.
- `test/bootstrap.test.ts`: `factory new`, the first commit in the pretend GitHub, and the real files of `bootstrap`. The product's tests and hidden tests run as programs on the machine, and the pretend pipeline starts the merged commit.
  A good screen goes live after three approvals and one deployment. A screen that breaks only live is a question with `retry` and `stop`, and there is no second deployment.
- 21 faults were planted one at a time, in the starter, the command, the path, the live check and the pretend pipeline. A test noticed each one.
- By hand, with Docker: the image was built and started by the lines of the CI workflow, as user 10001, without any right and with a root folder that cannot be written. `/health` 200, `/version` the commit, `/` 404, data can be written, and it stops at once.
  In the factory's sandbox image without a network, the first code passes its test and starts.

After main was merged in on 1 January (design stage, live faults, trials, Cloudflare's login): the starter and `bootstrap` needed no change. `bootstrap` has no stage `design` on purpose. The README says how to add it, and
the loader accepts the result, also with `repair` and `watch`. No run has tried either on a new product.

**Not proved:** a real GitHub with these workflows, the SSH way, the files in a real cluster, gVisor, a private repository or image, and a real model that builds the first screen. In `bootstrap.test.ts` the security scan and the review are pretend, and no sandbox is used.

## Requests, 31 December

What people ask for in GitHub issues becomes a run or a research question. How to use it is in the README under "Requests". Live since pull request 38.

**The first real sorting**, linkding, 31 December: GitHub's real answers have the expected form. 212 issues became 205 requests, none failed, for about $0.03 to $0.06. Kinds and wordings were good. Two things were weak:

- **Repeats were missed.** Only 7 groups of two came out. Each batch did see the wordings of all earlier groups (212 is below the limit of 300). But the role said "if you are not sure, they are not the same", the question was one of five for each
  request, and nobody ever came back to an answer. One join was wrong: two projects that each want to be listed on a community page.
- **It did not know what is built.** The top suggestion was something that the factory itself had merged the day before.

**The first real issue became a merged change** without anybody typing it again: one run from the page "Requests", three approvals, $0.66, right at the first try, and the main branch was green afterwards.

**What changed:** `SAME` in `sorter.ts` says what "the same" means, for every product. When no batch is left, one more question holds the finished wordings against each other (`toLook`, `lookAt`, `readCompared`).

- **It can only join groups and give a hint.** The same answer also says which requests are probably settled by a finished, merged run. The model gets the title and the approved goal of these runs, read out of the log by `merged()`: no criteria, no hidden tests. The page shows "Probably built already" with the run.
  A run that began with a request needs no model: the page shows "Built already". Nothing is hidden or closed by either.
  A run does not count while main's record in `factory.undone` says that one of its merges was undone (see "Measured results, 1 January"). There is no second record. "Not known" counts as built, because the log says that it was merged.
- **It runs only for something new:** a wording that was never compared (`requests.compared` holds the one that was) or a merged run that no look has seen. At most 100 new wordings at once, each against up to 1000. What it says about two old ones is left out.
- **It is a row in `factory.sorts`** with `runs` set, so the month's limit, the looking up of the cost after a crash and the page "Metrics" work as for a batch. After a failure it tries 25 at once, then waits for something new, and the page says so. A call that never reached the model does not count.
- **After the update** the 205 existing requests are looked at once, in three looks (100, 100, 5). Expected: about $0.01 to $0.02 together, and at most the role's $0.05 for each look. Later about $0.002 to $0.005 for each time something new arrives.

- **Files:** `src/requests/`: `loop.ts` (reads and sorts, next to the engine like the messages, never in a workflow, not with `--fake`), `github.ts` (the form of `list_issues`), `sorter.ts` (the question and the strict reading of the answer),
  `groups.ts` (which requests are the same), `store.ts` and `tables.ts` (three tables), `asks.ts` (what the page, a run and research get). The page is `ui/src/screens/requests.tsx`.
- **Two keys, each for one thing.** The reader's key has only `list_issues`, only the listed repositories, one cent and ten minutes. The sorter's key has only the model, no tool. The live test tries the other things with both.
- **`outside` in a feature** is for the words of strangers: plain strings. `asked()` in `src/engine/engine.ts` gives it to the first stage only, and only if that writes requirements or looks for problems. No check gets it.
  Whoever brings in other words of strangers uses this field. `requests` (ids) and `groups` (ids) stand next to it and hold no words, so a check may read them. A feature file may not have any of the three.
- **`ENGINE_VERSION` did not change:** no step changed its place, and a run without these fields goes as before.
- **Money:** a batch is written down with its whole budget before the call, and gets the real cost at its end. After a crash the next engine looks up the cost, closes the key and counts the try. A request is tried in a batch of 20,
  then in one of 5, each with one more call when the answer is wrong. Then it waits until its text changes. If no call was paid, the try does not count, and the pause doubles from a minute to an hour.
- **A group** has a first request, the oldest one, and all others point at it directly. "The same" goes in both directions, so a circle is just a group. A closed first request stays the first one, and the group is open while one of them is.
  "Not the same" on the first one makes the next one the first. `apart` keeps for ever what a person took out.
- **An old page** cannot act on a group that changed: each answer carries a mark of the group's ids. One group has at most one open run, also after a double click.
- **Addresses of issues** are cut out of commit messages and pull requests (`src/runner/refs.ts`), also if an agent wrote them there. A title with an address, `#12` or `@name` is refused at the start.
- **The test "sorting is paid from the month's money"** failed now and then. That was a race in the test only: the loop still ran and looked up the cost of a batch that the test had written by hand. The test now stops the loop first.
- **Later channels** need a reader like `github.ts` that gives `Issue`s with ids of their own. The tables, the sorter and the page do not know GitHub.

Known limits:

- The look at the finished wordings has not run with the real model yet. Whether it finds the missed repeats of linkding must be seen after the merge. Its test with the real gateway and a pretend model passed on 1 January, in both modes.
- An issue that was deleted or moved to another repository stays in the list, because GitHub does not tell. "Not now" hides it.
- Nothing measures how well the model groups. "Not the same" undoes a wrong join, one issue at a time. A group joined to one under "Not now" is hidden with it, as before.
- A wrong "Probably built already" cannot be taken away on the page. It goes when the words of the request change.
- A batch sees at most 300 known groups, and a look at most 1000. With more, some old rare ones are not compared with each other.

## Measured results, 1 January

Two things, so that the factory is improved from results and not from impressions. How to use them is in the README.

### What became of each merge

- **Files:** `src/undone/undone.ts` (a pure function), `src/undone/reader.ts` (a loop in the engine's process, next to the one for costs), `Repos.after` in `src/runner/git.ts`.
  Tables `factory.undone` and `factory.undone_read`. No row means "not known", never "kept".
- **Only what Git and GitHub write** at the start of a line counts, by commit or by number in the same repository. A revert of a revert brings the change back.
- **Limits:** a repair that replaces a change is not seen. Undoing one of several commits of a merge counts as undoing the merge. If one squashed commit holds both a revert and the revert of that revert, they cannot be told apart.

### Trials of a role

- **Files:** `src/trials/` (`tasks.ts` which runs fit, `verdict.ts` the rule, `trial.ts` start and show, `accepted.ts` the file `trials.json`). Tables `factory.trials` and `factory.trial_runs`.
- **A trial run is a normal run** of a made-up pipeline `trial` with its own saved definition: the folder of now with one version of the role, and the product file, commit and approved results of the old run.
  It has no effects, no approvals and no check that needs a pull request. Hidden tests stay in the log of the old run; the definition only names them.
- **`ENGINE_VERSION` did not change.** All new steps are behind `ctx.d.trial`, so an ordinary run replays as before.
  Checked on 1 January: a run with five services was begun by the engine of main, killed at 8 different points, and finished by this one, each time with the result of a run that nobody interrupted.
- **Measured and failed:** still failing after the repair rounds, out of time, out of its own budget, or no usable result. Everything else without a result is "not measured": a broken check, a provider that is away, the month's limit.
  After the first such run the others stop, because there can be no verdict any more. Checks of a trial go before its new attempts, so that a broken check is seen early.
- **Order:** both sides of a task start next to each other, and each one is first about half of the time. So a change in the outside world touches both alike.
- **Real work first:** DBOS keeps priorities only inside one product. So a trial's work also gives its place back while other work waits for it.
- **The verdict** is a one-sided randomisation test that swaps the two sides inside each task. It is exact up to 200,000 combinations; above that it draws 20,000 times with the seed that is saved in the rule. The same logs always give the same verdict.
  In a simulation with two equal versions, under 12% of the trials were accepted; the rule allows 10%.
- **Packages:** a planner in a trial may only ask for the packages that were approved in the old run. Nothing is looked up again.
- **Internet addresses:** `taskOf` takes them from `opens` in the approval of the old plan, never from the plan itself, and puts them in `at.hosts` of the component, the same for both sides.
  `readPlan` keeps those in `hosts` and moves every other one to `closed`, so nothing later can open it: agents, checks and the words of the prompt all read `hosts`. It costs no question and
  no repair. The event `trial.closed` holds the names, and `trial show` and the page say them. A malformed name still sends the plan back. `allow_hosts` of the folder is open as for every run.
- **What came with designs, releases, requests and maps, and what a trial does with it:** a run with an approved design is refused as a task, because hidden tests cannot judge screens.
  A trial's stages end at the hidden tests, so it never reaches a stage that deploys, and `definitionOf` leaves out `live` and `preview` of the component. It also leaves out `outside`, `requests` and
  `groups` of the feature: otherwise a trial would look like the newest run of a request and hold up a real one. A product with a `survey` is refused with a reason. New fields of this kind need the same look.

- **Proved** with real sandboxes, the gateway, Claude Code and a pretend model (`test:live`): a finished run was repeated three times with each of two builders. All six runs started from its old commit although
  main had moved on, its package was there, and the hidden tests ran. The old builder needed a repair each time and the new one did not, so the new one cost half and was accepted.
  No branch was made, nobody was asked, and no hidden test was in the agents' requests or sandboxes. The merge of the old run was written into its log by hand.
  A second live test has two old runs with the same plan, which asks for `example.com`. Only one of them has the approval that opened it. In the trial the builder reached that address for this one and not for the
  other, a third address never, and the result named what stayed closed. The log of the run without an approval is a copy made by hand.

- **Found by that live test:** OpenSandbox with Docker gave its sandboxes ports from 40000 to 60000, and the system takes its own connections from there too. Three taken ports in a row, and the sandbox
  did not start; the run then asked a person. `infra/compose.yaml` now gives ports from 20000 to 29999. The cluster does not use this setting.

Known limits:

- Never run with a real model. A small real trial is due after the merge.
- Hidden tests judge only whether the work does what was asked. They say nothing about how the code reads, and the reviewer does not work in a trial.
- A role with reading tools may find the finished work on the internet. `trial start` warns about it.
- A task of which the old commit is gone from the main repository cannot be repeated, and is seen only after the start.
- Products with several components, and plans with several parts, are left out.


## Live faults, 1 January

How to use it is in the README under "Faults in the live product". `linkding/` has the pipeline `repair`, and `watch` for the project `linkding` of the organization `whelp-vf`. Nothing arrives until that project, the token in the vault and `SENTRY_DSN` in the live Deployment exist.

- **Files:** `src/faults/`: `sentry.ts` (the reader), `clean.ts` (what is kept), `store.ts` and `tables.ts` (the table `factory.faults`), `watcher.ts` (runs in `serve`, beside the engine), `start.ts` (makes the run),
  `live.ts` (reads `live` of the components and `Store.releases`, so what deploying writes down). `src/runner/faults.ts` has the checks, `src/runner/proof.ts` runs a control and a proof, also for the reviewer. `ui/src/screens/faults.tsx` is the page.
- **`ENGINE_VERSION` did not change:** a diagnosis is a plan with more in it. No step moved.
- **A plan may be the first stage for the words of strangers only** if it has the gate `repeats-fault` and `approval: always`. Any other plan stage is refused, and so is `fault-gone` without `repeats-fault` before it.
- **One fault has one open run.** The row is locked while the run is made, in the same transaction. Messages are written down before they are sent.
- **Not sure means no.** An agent that says it is not sure, or whose test does not repeat the fault, gets one more try with the reason. The same answer again asks a person.
- **While something is going live,** no fault is recorded: Sentry keeps its issues until later. This is also so while a release is held and waits for a person. After a release that failed nobody knows what runs, so nothing is
  tied to a version. A run that ended in the middle of a release counts as failed, not as going on.
- **A repair goes live like any other change,** with the stage `deploys: true` in its path: same checks, same approval of the merge, same way back. The loader refuses a path `repair` without such a stage if another path has one
  and a product with `live` is watched. Otherwise approved repairs would never reach people.
- **A choice that Enrike should know:** a repair has no requirements, so no hidden tests. The rule "`live-tests` needs an earlier stage that outputs requirements" does not count for a path that begins with a diagnosis, and there the
  check is `skipped` and says that it tried nothing. So a live repair is judged by `live-version` only: the right commit, and the ready path answers. This matters for linkding, which has `tests: hidden`.
- **No internet address for a repair.** The diagnosing agent read words of strangers, so its plan may not ask for one: `readDiagnosis` refuses it, the gate `repeats-fault` is always `block`, and the prompt says so. Its sandbox and
  that of `repeats-fault` reach only what `allow_hosts` opens for everybody.
- **"Fixed"** means that the release with the commit of the repair is `live`, `replaced` or `included`. For `included` the release that brought it counts, which can be one of another run.
- **When a repair came back,** only a person starts the next one, also with `starts: factory`.
- **A health address** counts as down after three misses in a row, and only 200 counts as an answer. It closes by itself.
- **Proved** with the database and the pretend engine (`test/faults.test.ts`): pages, limits and cuts of Sentry, one row, one run and one message with kills around each, nothing personal in the database, files, logs and messages.
- **Proved** with the real runner, checks, watcher, pull requests and releases, in folders instead of sandboxes (`test/repair.test.ts`): a planted fault became a live repair. Its first deployment failed, the factory went back and the
  fault stayed "fix merged". The second try went live and it became "fixed", and "came back" only when that version reported it again. A test for another problem was sent back, and a change
  that only bent the test was stopped by `fault-gone`. A planted order to the agent stood in no later prompt, commit or pull request.
- **Proved** with real sandboxes, the gateway and Claude Code (`npm run test:live`, 1 January, on `8722251`, with main merged in): the way from the fault to the merged repair, with both bad answers stopped. What strangers wrote reached the first agent only,
  none of the planted personal data was kept in the log, the evidence files or the pull request, and no sandbox was left. The full live test passed 37 of 37 in both modes, vault and `FACTORY_VAULT=file`.
  Sentry, GitHub and the model's answers were pretend. The engine was not killed during this repair; the kills there are in other tests.

Known limits:

- Never run with the real Sentry, a real model or a live product. The form of its answers is from its documentation.
- The live test of a repair ends at the merge and puts nothing live.
- If a repair was taken back, failed or dropped, and a later release of another run brings it along, the fault stays "fix merged". The watcher reads releases only, and does not ask git what a commit holds.
- Names in the text of an error cannot be recognised and stay in it.
- A test that raises the exception by itself cannot be told from a real one. The page asks the person to look.
- In a product with several components the agent cannot try its test itself. The check still runs it. A repair is one phase, and its test belongs to one component.

## Next: step 2, second half

1. First real run by Enrike on his machine: `npm run first-run`. Read `.factory/first-run/report.txt` and the files next to
   it, then fix what a Mac or a real model shows. On his Mac he uses OrbStack.
   Order of the missing parts, from Enrike on 28 December: factory identity and pull request follow-up first; review and
   security scan, login, backups, triage, previews, queue and messages in the near future; ready environments and
   measurement later; health alerts in the backlog. Research and proposals for each, not confirmed by him yet:
   https://claude.ai/artifact/7YHe3nk5JYtKo1We3UVo4s
2. Done for GitHub. GitLab next, then Bitbucket Cloud and Data Center.
3. Hidden scenarios are connected as a gate, in a sandbox. Running them against a preview comes with previews.
4. Done: source checks for knowledge notes, `src/runner/sources.ts`.
5. Logins for the page, before anybody else uses it.
6. A secret store: OpenBao is built, see "Decided on 29 December: OpenBao". Next for it: keys of products, by product and environment.

Pass test: 10 small features go through on `demo-product`, with cost and human time recorded for each.

## Decided on 28 December: sandbox, gateway, MCP, secrets

Enrike confirmed OpenSandbox, agentgateway (since replaced by LiteLLM, see below) and a separate tool list for each stage,
confirmed the connection order and put the Anthropic key in place.
All of it was tested on Docker with pretend services only.

- **OpenSandbox 1.3.1:** starting the same task twice makes two sandboxes, so look one up by label first. Run long
  jobs in the background and reconnect with the command id. Its key hiding made each start take 18 seconds in the
  test, so use it only where a stage needs it; model and MCP keys sit in the gateway instead.
- **Budget** is enforced by the gateway. The last call can go slightly over, because its cost is known afterwards.
  Claude Code keeps retrying after that, for free, so the runner closes the sandbox to clean up.
- **Runner and sandbox:** OpenSandbox is only the sandbox. The runner is our code. Checks run in a second sandbox.
- **Environment variables:** settings have values in the product file. Secrets have names only. Sandboxes get test values.
- **Keys** live in `~/.software-factory/secrets.env` or in the vault, read by the gateway through `$ANTHROPIC_API_KEY` or `$OPENROUTER_API_KEY` in its config.
  Tested with a pretend key. Names are in `secrets.example.env`. Never ask for a value in chat.
- **First MCP server:** GitHub, read-only. Then Linear, then Sentry. Confirmed by Enrike.
- **Triggers** (GitHub issue, Linear, Slack) start runs. They are not MCP tools and come after the first live path.

## Decided on 29 December: LiteLLM becomes the gateway

Enrike chose LiteLLM 1.115.1 after a new comparison with agentgateway and Bifrost, and accepted it after a first real run.
agentgateway is removed. An older setup may still have its database `gateway` and the files `pass.pem` and `gateway.kind`. Nothing uses them.

- `src/runner/litellm.ts` is the gateway, `src/runner/gateway.ts` what the runner expects from one. `src/tools.ts` is `factory tools`.
- **One key per attempt** for models and tools, made from `attempt.key`, so a restarted engine finds the same one. It opens only
  `/v1/messages` and `/mcp`. LiteLLM's own key is `gateway.key`; no sandbox gets it.
- **Its own database user.** `infra/litellm.sql` runs at every `up` and makes the user `litellm`, which can open only the database `litellm`.
  It also takes over tables of an older setup, and closes every database for users who are not named. The password is in `litellm-db.key`.
- **Budget reservation is off.** By default LiteLLM sets aside the highest possible price of each call, so an agent with several calls at
  once was refused with nearly nothing spent. Without it the last calls can go slightly over.
- **Unknown models** need `model_info` with `supports_adaptive_thinking` and `supports_output_config`, or LiteLLM changes their thinking settings.
- **Costs are written a few seconds late.** `finalSpend` waits until every answer in the agent's conversation (`message.id`) has its line in LiteLLM (`request_id`). It only reads.
  After an agent that was cut off, no new line may come for 10 seconds; LiteLLM writes every 1 to 6. Until 30 December it made a refused call to a model named `settle` for this.
- **An attempt that fails before its agent starts closes its key.** Before 30 December such keys stayed open.
- A used-up budget is answered with 422, so Claude Code stops at once and does not repeat the call.
- **Prompts and answers are stored** (`store_prompts_in_spend_logs`), for LiteLLM's page Logs. It works without `store_model_in_db`, which stays off. Every single text is cut to its
  first 716 and last 1331 characters (`MAX_STRING_LENGTH_PROMPT_IN_DB`, 2048). In a test with 100 KB in each call, one call took about 20 KB on disk, 7 without the texts. Nothing deletes old ones, and the daily backups contain them.
  They can hold hidden tests. An attempt's key can read its own lines and gets nothing of another's (`test:live`). The factory reads costs from `/spend/logs/v2`, which leaves the prompts out.
- Tool names are now `mcp__factory__github-search_issues`: with the server's name in front.
- **Proved with a pretend model:** `test:live` passes with 44 kills and 9 model calls, and `test/live/guided.test.ts` with
  LiteLLM. The kill test found one fault, in the way `finalSpend` worked then: after the key was deleted, it waited for ever.
- **First real run**, 29 December: linkding PR 6, $0.20, the same in LiteLLM and the factory. The reviewer's model (GLM 5.4) found nothing but did
  not save its result, so the review did not count. The first request through LiteLLM is the same as without it.
- Not tried yet: a real MCP server. Several runs at once: see "The queue".

## Decided on 29 December: OpenBao holds the keys

Enrike chose OpenBao after a comparison with Infisical and Vault: https://claude.ai/artifact/Lgb45LdivMAneQ4bh1CCzC. After a
real run it was accepted, and OpenBao 2.7.4 is the default. `FACTORY_VAULT=file` still chooses `secrets.env`. Enrike agreed to
delete `github-app.json` and the values in `secrets.env` on the Mac, and decided against a backup outside the server. So the vaults on the server and on the Mac
are the only copies: do not delete the Mac's Docker volumes or the data of its cluster. `github-app` and `first-run` now find the app's key in the vault.

- `src/runner/vault.ts` is the only code that knows OpenBao. `infra/openbao/vault.hcl` sets it up at its first start, `cluster.hcl` adds the
  Kubernetes login. OpenBao runs these settings **once**. `keepPolicy` repeats the engine's policy at each `up`. Another change to a policy or a login needs a call to its API.
- `openVault(home)` reads all keys once, when a process starts. `home.secrets()` stays synchronous, and refuses to answer if the vault is
  chosen but was not opened: falling back to the file would quietly use an old key. A new entry point must call `openVault` first.
- Service keys are at `kv/factory/NAME`, the GitHub app as `GITHUB_APP`. Test keys of products are at `kv/products/PRODUCT/test/NAME`, see "Test keys outside the sandbox". Other environments do not exist yet.
- The gateway still gets its keys as environment variables, only the ones it needs. LiteLLM's own vault connection needs a paid licence.
- `vault.key` opens the data at each start. On a server it should come from a cloud key service instead of a file.
- `infra/kubernetes/postgres.yaml` is now separate, because `cluster up` starts the database and the vault before it checks the keys.
- The factory's own keys (`attempt.key`, `gateway.key`, `database.key` and others) are still files, and secrets in the cluster.
- Not encrypted between the vault and the engine inside the cluster. Its log is only kept as long as its container.
- Tested on 29 December with invented keys and a pretend model, with LiteLLM: `test:live` (5 tests, wrong values in `secrets.env` on purpose) and
  `test/live/cluster.test.ts` in k3s 1.37 (4 tests).
- **First real run**, 29 December, in OrbStack's cluster: `run-6770a3cc`, linkding PR 7, $0.34, the same in LiteLLM and the factory, no repairs. The reviewer's result was saved.
- Found on the way: `kubectl apply` leaves old entries in a Secret, so the old key files stayed next to the engine. `cluster up` now also uses `replace`.
- Starting a run with a changed copy of a factory folder also publishes that copy's limits on the page. The next `cluster up` puts the normal ones back.
- Found on the way: after `cluster down`, `cluster up` left the database, the gateway and the page off. Their files now say `replicas: 1`.

## gVisor, 30 December

Enrike did not want plain containers. The server is a virtual machine without `/dev/kvm`, so Kata and Firecracker cannot run there. gVisor can.
**On the server since 30 December, 06:43 in Baku,** with 7f072bd. A sandbox there had gVisor's kernel, reached `api.osv.dev` when it was given that host, and nothing else.
A new server needs `infra/server/gvisor.sh` once, as root (it restarts k3s; about 5 seconds here), then `./server.command cluster up`.

- `FACTORY_ISOLATION` is `gvisor` (the default for a cluster) or `container`. `cluster up` starts a small pod in gVisor and reads its kernel's name before it
  changes the running factory. OrbStack's cluster needs `container`. Docker on the Mac (`up`) is unchanged: ordinary containers with OpenSandbox's own fence.
- **The fence moved.** OpenSandbox 1.3.1 refuses its own fence (`networkPolicy`) together with gVisor. So in gVisor mode the policy `sandboxes`
  (`fence-gvisor.yaml`) has to hold alone, and is closed: only the gateway and `exit`, no names, no internet. The cluster's network must enforce policies; k3s does.
- **A new pod is open for a moment** before the cluster applies the policy (seen 57 ms after its start). `fence` in `sandbox.ts` waits in every new sandbox until the
  cluster's own address is out of reach and `exit` answers, and also checks the kernel. Otherwise the sandbox is closed and not used. No agent or product code runs before that.
- **`src/exit.ts`, the pod `exit`,** is the only way to the hosts in `allow_hosts`, `api.osv.dev` and the package registries. The engine puts a signed pass into the sandbox, good for
  its hosts and its time. Programs find it through `HTTPS_PROXY`; one that ignores that setting gets nowhere. Only port 443, and never an address on the inside.
- `find` closes a sandbox that is not in gVisor, so one that was left by the older setup is not used again.
- gVisor's version is fixed in `gvisor.sh`. To update it: new version and fingerprint, run it again.
- No name can be looked up inside: the sandbox's DNS address is its own, so a lookup fails at once instead of waiting for minutes.
- Tests: `test/isolation.test.ts` and `test/live/cluster.test.ts`. On a test machine whose network signs HTTPS again, give its certificate in `FACTORY_TEST_CA`.
- **Tested on 30 December** in a new k3s 1.37.4 on a machine without `/dev/kvm`, with a pretend model and a pretend GitHub: cluster test 5 of 5, from idea to merge.
  linkding's own 1408 tests took 203 s with and without gVisor (one run each); `git add` of its files took twice as long.
  Also in that cluster with `FACTORY_ISOLATION=container` (4 of 4), and `test/live/live.test.ts` with Docker (7 of 7).
- **New packages work through `exit`:** with linkding's own rule and lists, uv chose and installed `humanize` and `psutil` from the real PyPI in gVisor, and they could be
  used in a sandbox without a network. A package with nothing ready-made for this Python needs a compiler from elsewhere; that address is refused, as it should be.
- **First real run in gVisor**, 30 December: `run-fe877ead` added openpyxl to linkding and was merged. PyPI and `api.osv.dev` were reached through `exit`, and nothing was refused.

## Developing on the server, 30 December

Enrike wanted the work on the factory itself off his Mac too. It happens on the same server, as the user `dev`.

- **`dev` is not root** and is limited to 14 GB and 4 processors. It has its own Docker without root rights, none of the factory's keys, and a GitHub token for this
  repository only, which cannot change `.github/workflows`. The firewall table `dev_fence` keeps `dev` and its containers away from the cluster.
- **Claude** is reachable through Remote Control: the user service `claude-remote`, with a git worktree for each session, at most 4 at once. `dev` needs `loginctl enable-linger`,
  otherwise its services stop when its last login ends. This happened once.
- **Tests** there on 30 December: `npm test` 119 of 119, `npm run test:live` 17 of 17. The second needs `FACTORY_DOCKER_SOCKET` (set for `dev`) and `host-gateway-ip` 10.0.2.2
  in its Docker's settings, so that containers reach the machine's own ports.
- Node comes from nodejs.org. Ubuntu's own 22.22 cannot run the TypeScript files.
- Nobody may get user number 1000 there: the factory's programs use it. Ubuntu's service `nftables` must stay off, because it clears k3s's rules when it starts.
- **Deploying:** `sudo factory-deploy COMMIT`, from `infra/server/factory-deploy`. It is the only thing `dev` may start as root. It takes a full commit that is on GitHub's main and
  not older than the running one, checks that all key files are in place (`cluster up` would make missing ones anew, and those would not open the database and the vault),
  refuses while a run works (`--runs-open` allows that) or when an open run needs the older engine, and runs once at a time.
  Whoever can merge into main decides what runs as root.
- **Deploying by itself** (Enrike asked for it on 30 December; on since that day, 11:00 UTC): `infra/server/factory-autodeploy`, a timer of `dev`, looks at GitHub's main every two minutes.
  When CI passed for main's newest commit, it starts `sudo factory-deploy` with it. So his merge is the approval: nobody merges without his word, and a deployment by hand still needs it.
  It waits while a run works and tries again every ten minutes. A failed deployment is not tried again until a person removes `~/.local/state/factory-autodeploy/failed`.
  Slack tells once that it failed: the timer calls `sudo factory-deploy COMMIT --failed`, because only root reaches the vault with Slack's key. The words are fixed; the reason is in
  `/var/lib/factory-deploy/last.log` (root) and `journalctl --user -u factory-autodeploy` (`dev`). While the cluster or its vault is away no message can leave, and it is tried again every two minutes.
  Red checks on main and waiting for open runs are not told.
  GitHub shows each deployment under "Deployments" on the repository's page (Enrike asked for it on 30 December): one per commit, as started, waiting, done or failed. The words are fixed, because that page is public.
  It needs "Deployments: read and write" on the token of `dev`. Without it, or while GitHub is away, the deployment goes on, the log has one line about it at each look, and the last state is sent later.
  Not yet seen with the real GitHub. The timer keeps it in `show`, `shown` and `deployment` in its state folder.
  Turn on, as `dev`, in a checkout of main: `install -m 755 infra/server/factory-autodeploy ~/.local/bin/`, `install -m 644 infra/server/factory-autodeploy.{service,timer} ~/.config/systemd/user/`,
  `systemctl --user daemon-reload`, `systemctl --user enable --now factory-autodeploy.timer`. Turn off: `systemctl --user disable --now factory-autodeploy.timer`.
  A change to these files must be installed again.
- It keeps its own copy of the code, `last.log`, `deployed` and `history` in `/var/lib/factory-deploy`. The keys are in `/root/.software-factory`.
  Going back to an older commit is for root: `FACTORY_ON_SERVER=1 ./server.command cluster up` in that copy, then write the commit into `deployed`.
- **Set up once, as root:** Node in `/opt/node`, the key files, the running commit in `/var/lib/factory-deploy/deployed`, the script in `/usr/local/sbin` (owner root, 755), and in
  `/etc/sudoers.d/factory-deploy` the line `dev ALL=(root) NOPASSWD: /usr/local/sbin/factory-deploy`. A change to the script needs root to install it again.
- The first deployment this way was on 30 December: `ca80b0d`, in 40 seconds, started by `dev`. Only `engine`, `web`, `gate` and `exit` were replaced.
- This note is the first change made there from the Claude project.
- The first deployment by itself was `0c714fe` on the same day: 39 seconds, about three minutes after CI passed.
- Not tested yet: a restart of the server, a real run since these deployments, and a real failed deployment.
