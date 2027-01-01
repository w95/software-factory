# Software factory blueprint: build from scratch

Dec 28, 2026 · @Enrike

## Recommendation

**Yes. Build your own core from scratch and reuse proven methods, not other people’s codebases.** SuperPlane is no longer the base. Nothing here deploys it.

The best open-source and commercial factories have converged on one loop: an agent produces something, independent checks test it, a person approves that exact version, and only then does separate code apply it. If research, design, release and learning use the same loop, one small engine can run the whole product cycle.

That is also the opening. The factories I studied are strongest from plan to merge. A single engine covering research through learning after release, defined as code, is not something I found done well.

- **Build:** the factory definition, the engine, gates, hidden tests, approvals, the goal check and the web app.
- **Use existing parts for:** the coding agent (Claude Code, Codex), sandboxes, saving workflow progress, product analytics.
- **Start with one live path:** idea to PRD to merged code, on the demo app. Add stages only after it works with real agents.

## The skeleton

*Diagram: One control plane runs the work; agents reach out only through the gateway (architecture · blue parts are the ones we build or configure)*

Factory definition, in git · Stages, roles, harness, tools, limits and names of secrets, never their values\
Control plane: one program, ours\
Web app · Approve, steer, read evidence, watch and stop sandboxes\
Engine: one loop for every stage · 1 Agent · Does the work · 2 Artifact · Fixed version · 3 Gates · Save evidence · 4 Approval · By a person · 5 Effect · Applies the work · Gate fails: retry, two times at most · Research, define, design, plan, build, verify, release, operate, learn\
Runner · Opens a sandbox, starts the harness, · collects the result, closes the sandbox\
Event log · Every fact, in order · Kept in Postgres\
Effects · Run only when the rules allow · Use the Git and release keys\
OpenSandbox: locked rooms, opened for one job · Work sandbox · Harness: Claude Code or other · Code, task, chosen knowledge · Test settings, no real keys · Check sandbox · Runs the tests on that version · No agent has touched it\
Your Git and CI/CD · GitHub, GitLab or Bitbucket · Pipeline results come back · Deploys with production keys\
Gateway: LiteLLM · Checks the budget, the model and the tools allowed for this stage · Adds the real keys, records tokens and cost\
Secrets · Real values, outside git · A file now, a secret store next\
Models · Anthropic first · OpenAI, DeepSeek and others\
MCP tools, read only · GitHub first · Then Linear, Sentry, Notion\
The only way out

Each stage differs only in what the agent produces, what checks it and what happens on approval. Adding a stage means adding a file, not code.

| Stage | Agent produces | Gates | Person approves | Effect |
| --- | --- | --- | --- | --- |
| Research | Cited findings, ranked problems | Every claim has a working source | Which problem to solve | Saves to the product’s knowledge folder |
| Define | PRD, success metric, acceptance criteria | No missing fields; every criterion testable | The PRD | Commits the contract |
| Design | Flows, mockups, or a clickable prototype | Covers every criterion; accessibility checks | The design | Commits the design |
| Plan | Small tasks and hidden tests | Every criterion has a hidden test the builder cannot read | The plan, for risky work only | Creates the tasks |
| Build | A pull request with evidence | Tests, security scan, protected files, review by a second agent | None yet | Deploys a preview |
| Verify | Hidden test results, screenshots | All criteria met on this exact commit | The change | Merges |
| Release | A rollout plan | Health checks at each step | First release of risky changes | Widens or rolls back |
| Operate | Incident diagnosis | Reproduces the fault | The fix, through Build | Opens a task |
| Learn | Result compared with the goal | Enough data; no limits broken | Keep, change or remove | Starts the next round |

### The factory is a folder

```text
factory/
  factory.yaml             limits, and a path for each type of work
  products/<id>.yaml       components, repositories, who uses what
  stages/build.yaml        role, output, gates, approval, effects
  roles/builder.md         harness, model, tools; then instructions (step 2)
  mcp/<server>.yaml        address, approved tools, secret name (step 2)
  features/<id>.yaml       criteria and success metric for one feature
  scenarios/<id>/          hidden tests; builders never see this folder
  knowledge/<product>/     approved facts, decisions and lessons
  scorers/  benchmarks/    how the factory grades itself (step 6)
```

Changes go through a pull request that shows what will behave differently. Work already running keeps the version it started with.

## Any product, any size

**A product is always a map of components, even when there is only one.** A small app is a map with one entry; a microservice product has many. The engine does not treat them differently.

| Situation | How the factory handles it |
| --- | --- |
| New product | A first run designs it and ships a thin working version: one screen, one route, one deployment. Features follow |
| Existing product | A first run changes nothing. It maps components, contracts and commands, and records which tests pass today. A person approves the map before any agent may edit |
| Small fix | A short path: plan, build, check, release |
| Large product | Split into features, then phases. Each phase is checked, approved and released before the next starts |

**The limit is adapters, not the engine.** Hidden tests work over HTTP today, so web apps and services come first. Mobile, desktop, data and infrastructure each need their own way to test and release, and none exists yet.

### Microservices

Each component lists the contracts it provides and uses, such as `orders-api`. Components can live in one repository or many. From that map the factory works out what a change can break and what must go first.

1. **Plan in phases.** A breaking change takes three: add the new form, move every service that uses it, then remove the old form. The engine refuses any other order.
2. **Build side by side.** Each service gets its own agent and its own tests. Services that do not depend on each other are built at the same time.
3. **Check the set.** Services are tested alone, then against their contracts, then together. If the set fails, only the service at fault is rebuilt.
4. **Approve the set.** One approval covers the exact version of every service in the phase. If one changes, the approval no longer counts.
5. **Release in order.** Providers go before the services that use them.

Two existing methods fit step 3. [Pact’s can-i-deploy](https://docs.pact.io/can_i_deploy) asks whether a version works with what is already running in an environment. [Shared baseline testing](https://thenewstack.io/scale-microservices-testing-without-duplicating-environments/) runs only the changed services and sends test requests to them, so 50 services do not need 50 copies.

The engine already does the phases, order, set approval and targeted rebuilds. Real contract checks and test environments come in step 3 of the build.

## Knowledge and memory

There are four kinds, kept apart because they need different levels of trust.

| Kind | What it holds | Where | Who can add to it |
| --- | --- | --- | --- |
| Product knowledge | Decisions, conventions, facts, runbooks | Markdown in the factory folder | A person, through a pull request |
| Run memory | Results, failures and feedback of the current work | Event log | The engine |
| Lessons | Repeated failures and reviewers’ comments | A list of proposals | Anyone proposes; a person accepts, and it becomes product knowledge |
| Factory memory | Which roles, models and gates perform well | Event log and benchmarks | The engine, from step 6 |

- **Agents get a selection, not everything.** The engine picks notes that match the product, component and stage, up to a size limit.
- **Every note names its source.** If the source no longer supports it, or its review date has passed, the note is held back. [GitHub Copilot’s memory](https://docs.github.com/en/copilot/concepts/prompting-and-context/copilot-memory) also checks sources before use.
- **The log records what each agent was given** and what was left out, so you can trace a bad result to a bad note.
- **Agents do not write their own memory.** A mistake, or harmful text from a web page, would otherwise spread to every later run.
- **Hidden tests never enter memory.**

Selection, the log record and lesson proposals are built. Sources are checked against the main branch of the product's repositories. Search by meaning waits until simple matching proves too weak.

## Running agents

**The sandbox is a locked room. The runner is our code that uses it.** Every model and tool call goes through one gateway, which holds the real keys. The engine, runner, sandboxes, gateway and test gate are built and tested together with real Claude Code and a pretend model.

| Part | Job | Choice |
| --- | --- | --- |
| Engine | Decides what runs next and records it | Ours, built |
| Runner | Opens a sandbox, loads the code, starts the harness, collects the result and cost, closes the sandbox | Ours, step 2 |
| Sandbox | Keeps the agent away from your machine and other runs | OpenSandbox |
| Harness | The coding agent program inside the sandbox | Chosen per role |
| Gateway | The only way out to models and MCP tools: limits, cost, keys, log | LiteLLM |

### Runner and sandbox

**OpenSandbox is only the sandbox. The runner is our own code, part of the control plane, and it calls OpenSandbox.** Think of a hotel: OpenSandbox provides the rooms and locks, and the runner is the staff who prepare a room, let the guest in, collect the work and clear up.

|  | Runner | Sandbox |
| --- | --- | --- |
| What it is | A part of our TypeScript code | A locked container on Docker or Kubernetes |
| Who makes it | We do | OpenSandbox |
| Where it runs | Beside the engine, on your server | Apart from it, with its own files and network limits |
| How long it lives | As long as the factory runs | One attempt, then it is deleted |
| What it knows | The task, stage, harness, limits and which tools are allowed | Nothing about the factory |
| Do we trust it? | Yes | No. It runs code written by an agent |
| If we replace OpenSandbox | One adapter changes | A different product provides the room |

One attempt goes like this:

1. The engine asks the runner to do a stage.
2. The runner looks for a sandbox already labelled with this attempt. If there is none, it asks OpenSandbox for one. This avoids paying twice after a crash.
3. It copies in the code, the task and the chosen knowledge, and sets the plain settings and the temporary gateway key.
4. It starts the harness in the background and watches time and progress.
5. It collects the changes, the conversation and the cost, then deletes the sandbox.
6. For the gates, it opens a **second, clean sandbox** and runs the checks there. The agent never had access to it, so it cannot change the result.

### Choosing the harness

Each role names its harness and model, so the builder and the reviewer can differ. Changing either is a change to the factory folder, with a new version.

```yaml
# top of roles/builder.md
harness: claude-code
model: claude-sonnet-4-6
tools: [docs.search]
```

Claude Code, Codex and DeepSeek Harness all worked through the gateway in a test with a pretend model. Each needs a small adapter in the runner. Claude Code comes first. DeepSeek Harness is still a preview that warns of breaking changes, so it is supported as experimental.

### Designing your own stages

Anyone can add a stage, reorder stages, or write a new path, by adding files. We tested this by adding a security review before planning, without changing code. Two limits today: a new kind of check still needs code, until gates can run a command (step 2); and stages run in sequence, though services inside a stage run side by side.

Five rules are fixed in the engine and no file can switch them off:

1. An approval belongs to one exact version.
2. A check that could not run is not a pass.
3. Agents never apply their own work to the outside world.
4. A breaking change to a shared contract follows the safe order.
5. Every run keeps its factory version and its log.

### Model calls: one gateway

**We use [LiteLLM](https://github.com/BerriAI/litellm).** Enrike decided this on 29 December, after a second comparison. Enrike accepted it after a first real run. For each attempt the engine creates a key with a budget, one allowed model and the allowed tools, labelled with the run and stage. The key is deleted when the attempt ends.

| Tested with a pretend model | LiteLLM 1.115.1 | agentgateway 1.8.1 | Bifrost 2.10.0 |
| --- | --- | --- | --- |
| Budget for each attempt, right cost with cache | Yes | Yes | Yes |
| One limit for all runs together | Yes | No | Yes |
| Another provider answers when the first fails | Same call | The first call failed | Same call |
| Keeps the approved text of a tool | Yes | No | No |
| The engine can choose the key, so a restart finds it again | Yes | Yes | No |
| Memory | About 900 MB, plus Postgres | About 42 MB | About 100 MB |
| Extra time for each call | About 24 ms | Under 1 ms | About 1 ms |

What we record:

- **Every model call:** run, stage, model, tokens, cost, time and errors, in the gateway.
- **Every attempt:** total cost, in the event log, next to the work it paid for.
- **The full conversation:** saved by the runner as a file, because it can contain source code. Kept for a set time.
- **Export:** OpenTelemetry, so a customer can use their own monitoring.

**The gateway controls the budget, not the agent.** Once the budget is spent, it refuses every further call before the call reaches the provider, so retrying costs nothing. Two details from the tests:

- **The last call can go slightly over.** Its cost is known only after the answer arrives. One test spent $0.0195 on a $0.012 limit.
- **A blocked agent does not always stop.** With agentgateway, Claude Code kept retrying for the full 90 seconds of our test. With LiteLLM it stops at once. The runner closes the sandbox when the budget is gone. This is cleaning up, not a second budget.

LiteLLM has its admin page on the same port as the models, so sandboxes can reach it. Its key is random and never leaves the engine and the gateway, and an agent’s key opens only the model and tool addresses.

### Tools through MCP

Agents never connect to an MCP server directly. They connect to the gateway with a short-lived signed pass that names the run, the stage and the allowed tools. Other tools do not even appear.

| Stage | Useful tools | Access |
| --- | --- | --- |
| Research | Web search, product analytics, support tickets, documents | Read |
| Design | Design files, design system | Read |
| Plan and build | Library documentation, issue tracker | Read |
| Verify | Browser, running inside the sandbox | Test site only |
| Operate and learn | Errors, logs, analytics | Read |

- **Reading goes through MCP. Writing does not.** Creating a ticket or publishing a page is an effect: a person approves it, then separate code does it once.
- **Tools are approved by exact description.** A server can change a tool’s description after approval to mislead the agent. A person approves each text with `factory tools`. LiteLLM shows agents that text, whatever the server says later, and hides tools that nobody approved.
- **What a tool returns is untrusted text.** It can inform the work but never becomes knowledge by itself.
- **Prefer remote servers.** One that must run locally gets its own container and a fixed version, outside the agent’s sandbox.

### Which tools to connect first

**GitHub first, then Linear, then Sentry.** The commercial factories agree on a small core: code hosting, an issue tracker, errors, documents and chat.

| Product | Named connections |
| --- | --- |
| [Factory](https://factory.com/product/connectors) | 81 in its catalogue. For turning an error into a fix it recommends Sentry, GitHub, Linear, PagerDuty and Datadog |
| [Warp Factories](https://www.warp.dev/factories) | Work comes from Slack, Teams, Linear, Jira, GitHub and GitLab. MCP adds tools such as Sentry |
| [Obvious](https://www.obvious.ai/autobuild) | Linear, Jira, Notion, Confluence, Slack, GitHub, GitLab, Sentry, Datadog, PostHog and others |

| Order | Connect | Used in | Why now |
| --- | --- | --- | --- |
| 1 | GitHub | Research, plan, build | The demo product needs nothing else. It has a [read-only mode](https://github.com/github/github-mcp-server/blob/main/docs/server-configuration.md) |
| 2 | Linear, then Jira | Research, define, plan | The usual place where work starts. Linear has a [read-only address](https://linear.app/docs/mcp) |
| 3 | Sentry | Operate, learn | Needed when we build the back of the cycle |
| 4 | Notion or Confluence | Research, define | Existing decisions and requirements |
| 5 | Figma | Design | Needed with the Design stage |
| 6 | PostHog | Research, learn | Shows whether a feature helped |

**Our plan missed triggers.** All three products let work start where the team already is: an assigned ticket, a Slack mention or a schedule. A trigger starts a run. A tool lets an agent read during a run. They need separate code. After the first live path works, add the GitHub issue trigger, then Linear and Slack.

### Secrets and environment variables

**Files hold the names of secrets, never the values.** A stage can use only the secrets it lists.

| Secret | Where it is used | What the agent sees |
| --- | --- | --- |
| Model keys, MCP keys | Gateway | A key or pass for this attempt only |
| Git and deployment keys | Effects code, after approval | Nothing |
| Private package registry | OpenSandbox adds it to approved requests | A placeholder |
| Values the product needs to start, such as a test database password | Inside the sandbox | Test values only, never production |

Values are in OpenBao, behind a small interface. They come into it once from a protected file outside git. Other secret stores can plug in there later. The log records which secret was used, never its value, and saved output is scanned for leaks.

**Ordinary environment variables are different: their values may be written in the product file.** The rule is simple: if publishing the value would do no harm, it is a setting. Otherwise it is a secret.

```yaml
# products/notes.yaml
components:
  app:
    repository: acme/notes
    env:
      PORT: { value: "3000" }
      LOG_LEVEL: { value: debug, production: info }
      DATABASE_URL: { secret: true, test: "postgres://test@localhost/test" }
```

| Kind | Example | Value kept in | Sandbox gets |
| --- | --- | --- | --- |
| Setting | `PORT`, `LOG_LEVEL` | Product file, in git | The real value |
| Setting that differs in production | `LOG_LEVEL` | Product file, one value for each environment | The test value |
| Secret | `DATABASE_URL`, `STRIPE_KEY` | Hosting platform or secret store. Git has the name only | A harmless test value, or nothing |
| Set by the factory | Gateway address, temporary key | Created for each attempt | Yes, until the attempt ends |

- **An agent that needs a new variable must declare it.** A gate compares the variables the code reads with the declared list. It can miss names that the code builds while running.
- **A release waits for missing production values.** The web app shows the name, and a person adds the value on the hosting platform.
- **Variables sent to the browser are public.** Names such as `NEXT_PUBLIC_…` can never be marked as secrets.
- **For an existing product,** the first run collects the names of its variables, never the values.

**The Anthropic key goes in `~/.software-factory/secrets.env`,** on the machine that runs the factory, and from there into the vault. Only the gateway gets it. We tested this with a pretend key: the provider received it, and it did not appear in the gateway’s log.

**Keys for outside services, such as Stripe:**

| Where the code runs | Which key | Where a person puts it |
| --- | --- | --- |
| Building and normal tests | None. A harmless value and a pretend service | Product file |
| Tests that must call the real service | The provider’s test key. OpenSandbox adds it to requests to that provider only | Secret store |
| Production | The live key | The hosting platform |

**A secret store comes before the first real product.** A file is enough for one person and one key, but it has no access rules, history or rotation. It is OpenBao, the open source version of Vault: its free version has access rules, history, a log of every read and short-lived database logins. A connection to Vault or Infisical can be added for customers who already run one. Factory files do not change, because they hold only names.

### Git and CI/CD

**The factory works with your pipeline and does not replace it.** Steps 1 to 4 are built for GitHub and tested with a pretend GitHub. Step 5 is not built yet.

1. After its own quick tests pass, the factory pushes a branch and opens a pull request.
2. Your pipeline runs as usual, with its own secrets.
3. The factory reads the result for that exact commit as a gate. No result is not a pass.
4. A person approves that commit. The factory or a person merges it, depending on a setting, and your deployment runs.
5. The factory checks that the deployed version is the approved commit, then runs the hidden tests on it.

If an agent changes a pipeline file, such as `.github/workflows`, a person must make that change, because the file runs with the pipeline’s secrets. Our gate stops it, and the factory’s GitHub app has no permission for it.

| Order | Git service | Adapter |
| --- | --- | --- |
| 1 | GitHub, cloud and Enterprise | One |
| 2 | GitLab, cloud and self-managed | One, with a different address |
| 3 | Bitbucket Cloud | Its own |
| 4 | Bitbucket Data Center | Its own, because its API differs from Bitbucket Cloud |

### Evidence

**The factory collects evidence, never the agent.** What an agent says about its own work is a claim.

- **Saved today:** the change, the test command with its full output and result, the agent’s whole conversation, the cost, and who approved which version.
- **Next:** the link and result of the pipeline. Screenshots and video come in step 3.
- **Where:** facts go in the event log. Files go in a folder on the server, later in S3-type storage. The log keeps each file’s fingerprint, so a later change would be noticed. Known key values are removed first.

## Methods to reuse

These are ideas to rebuild, not code to copy.

### From commercial and in-house factories

| Method | Source | How the skeleton uses it |
| --- | --- | --- |
| Mix fixed steps with agent steps, and cap repair rounds at two | [Stripe Minions](https://stripe.dev/blog/minions-stripes-one-shot-end-to-end-coding-agents-part-2), over 1,300 merged pull requests a week | The engine’s basic design and its retry limit |
| Write the definition of done before the task list | [Factory Missions](https://factory.com/news/missions-architecture) | Acceptance criteria are approved in Define; planning cannot change them |
| Fresh reviewers who did not write the code | [Factory](https://factory.com/news/missions-architecture), [Anthropic](https://www.anthropic.com/engineering/harness-design-long-running-apps) | Gates and reviews always start with a clean context |
| Keep user scenarios outside the code, like a held-back exam | [StrongDM](https://factory.strongdm.ai/) | Hidden scenarios. Already built |
| Working copies of outside services for testing | [StrongDM](https://factory.strongdm.ai/techniques) | Later, when products depend on services you cannot test against |
| A short map file, with the detail in a docs folder that is the source of truth | [OpenAI](https://openai.com/index/harness-engineering/) | Each product has a knowledge folder that every stage reads and updates |
| Lint errors written as instructions for the agent | [OpenAI](https://openai.com/index/harness-engineering/) | Every gate returns what failed and how to reproduce it |
| Prebuilt snapshots so work starts quickly | [Ramp Inspect](https://builders.ramp.com/post/why-we-built-our-background-agent) | One prepared image per product, rebuilt on a schedule |
| Video and screenshots as proof | [Cursor](https://cursor.com/docs/cloud-agent/capabilities) | Evidence shown beside the approval button |
| Remove a part, then measure whether it was needed | [Anthropic](https://www.anthropic.com/engineering/harness-design-long-running-apps) | Each stage and gate can be switched off in a benchmark |

Two numbers set expectations. In Factory’s published example, a Slack clone, validation took 37% of a 16.5-hour run and found 81 issues. In Anthropic’s, a full planner, builder and evaluator setup cost $200 against $9 for a single agent, but the single agent’s core feature did not work.

### From open-source projects

| Method | Source | How the skeleton uses it |
| --- | --- | --- |
| Agents never hold write access; separate code applies approved work | [AgentRail](https://github.com/agentrail-co/software-factory/blob/main/docs/architecture-plan.md) | Step 5 of the loop |
| Approval belongs to one exact version; a new version clears it | AgentRail | Approvals store the commit or file hash |
| Four levels of strictness: record only, warn, block with override, block | AgentRail | The `level` field on each gate. New gates start as record only |
| A missing or timed-out check counts as a failure | AgentRail | Default for every blocking gate |
| Every waiting item has an owner, a reason and a deadline | AgentRail | The web app’s first screen |
| Append-only event log that builds every view | [Fabro](https://github.com/fabro-sh/fabro), AgentRail | One events table |
| Swap placeholder credentials for real ones outside the sandbox | [DevBox](https://github.com/rudderlabs/devbox) | The outgoing proxy |
| Analyst, product manager, UX and architect roles that write files | [BMAD](https://github.com/bmad-code-org/BMAD-METHOD) | Our own role prompts for Research, Define and Design |
| Portable layout for scorers and benchmarks | [Open Factory Spec](https://github.com/warpdotdev/open-factory-spec) | `scorers/` and `benchmarks/` |
| Release lanes with waiting times and rollback limits | [shipmill](https://github.com/shipmill/shipmill/blob/main/docs/release-lanes.md) | Release stage policy |
| Record what it would have merged before letting it merge | [Maku](https://github.com/Smana/maku) | Automatic approval is earned per type of change |
| Detect stalls and going in circles | [OctopusGarden](https://github.com/foundatron/octopusgarden) | Stop early when the same failure repeats |

### What not to copy

- **No human review at all.** StrongDM works this way. It relies on heavy investment in validation that you do not have yet.
- **An AI reviewer as the only gate.** Anthropic’s evaluator approved poor work until it had been tuned over several rounds. Ours stops the work only when it proves, with a test that fails, a problem that matters in normal use. Everything else is a remark for the person who decides.
- **Many roles from day one.** Anthropic removed parts of its setup as models improved. Start with a planner, a builder and a checker.

## Technology choices

Each outside part sits behind a small interface, because agents and sandboxes change monthly.

| Part | Choice | Why | Trade-off |
| --- | --- | --- | --- |
| Language | TypeScript throughout | One language for the engine, web app and agent libraries | Less suited to low-level network code |
| Database | Postgres only | Holds events, queues and state in one place | A laptop install needs Postgres too |
| Saving progress through crashes | [DBOS](https://docs.dbos.dev/architecture), an MIT-licensed library | Saves each step to your Postgres; no extra server | Recovery across several servers needs its Conductor service or manual work, so run one engine process at first |
| Sandbox | [OpenSandbox](https://github.com/opensandbox-group/OpenSandbox), from step 2 | Apache 2.0, on Docker or Kubernetes. A job survived its server being killed | In a cluster every sandbox runs in gVisor; in Docker it is an ordinary container. A virtual machine for each sandbox (Kata) is stronger and needs a server with virtualization |
| Gateway for models and MCP | [LiteLLM](https://github.com/BerriAI/litellm) | One program for both, with limits for all runs, a backup provider and approved tool texts | Needs about 1 GB of memory and Postgres |
| Harness | Claude Code first, then Codex | Direct adapters keep the most detail. [Vercel gives the same advice](https://vercel.com/changelog/use-acp-compatible-harnesses-with-the-ai-sdk-harness-layer) | One adapter to maintain per harness |
| Other harnesses | [Agent Client Protocol](https://zed.dev/acp) | One adapter then covers many | Added later |
| Product analytics | PostHog | One tool for usage, flags and experiments | Product data goes to PostHog unless you host it |
| Web app | React with live updates from the event log | Standard and quick to build | None significant |

Ruled out:

- **Daytona**, a popular sandbox, [closed its source in June 2026](https://www.daytona.io/dotfiles/updates/daytona-is-going-closed-source).
- **Temporal** is the most mature way to save progress, but it means running a separate cluster. Move to it only if DBOS becomes a limit. **OpenShell** has stricter control over agents, but lost running jobs when its service stopped. **Agent Substrate** and **kagent** need Kubernetes and suit large numbers of idle agents.
- **Writing our own progress-saving engine.** AgentRail did, and lists its edge cases among its top risks.

**Model billing.** [Anthropic’s terms](https://code.claude.com/docs/en/legal-and-compliance) tell developers building products to use API keys, not a Claude subscription. Customers should bring their own key, or you pay per use. Have a lawyer confirm before you sell.

## What was missing, compared with Factory, Warp and Obvious

**The core is right. The gaps are around it: how work arrives, who the factory is, a ready place to work, and what happens after a pull request opens.** This comes from their own documentation and product pages, read on 28 December 2026. Their pages describe features; we did not test them.

### Add before the first real product

| Missing part | What it does | Who has it | Infrastructure it needs |
| --- | --- | --- | --- |
| Factory identity | The factory works under its own account and never with a person’s token | [Factory](https://docs.factory.com/enterprise/agent-profiles.md), [Warp](https://docs.warp.dev/factories/security/) | A GitHub App, and later one for each Git service |
| Pull request follow-up | Answers review comments, repairs a failed pipeline, solves merge conflicts | Obvious repairs failed checks | A public address that receives webhooks |
| Ready environments | Each repository is installed, checked and saved once, so every job starts from a working state | [Obvious](https://www.obvious.ai/autobuild), [Factory](https://docs.factory.com/environments/overview.md) | Image builder, image registry, package cache, test databases |
| Independent review and security scan | A second agent reviews the change. Scanners look for leaked secrets and unsafe packages | All three review. Factory and Obvious also scan | Scanner images |
| Login for the web app | Needed as soon as it runs on a server and not on one laptop | All three | HTTPS address and a login service |
| Backups | The event log and the evidence are the only record of who approved what | Not described | Database backup and S3-type storage |

### Add with steps 3 to 6

| Missing part | What it does | Who has it | Step |
| --- | --- | --- | --- |
| Intake and triage | Collects requests from tickets, chat and errors, joins duplicates and sets the order | [Factory](https://docs.factory.com/automations/triage.md), [Warp](https://docs.warp.dev/factories/how-factories-work/) | 3 |
| Preview addresses | A person or a browser agent opens the running change. Only allowed people can, and it expires | [Warp](https://docs.warp.dev/factories/preview-urls/), Obvious | 3 |
| Queue and limits | How many jobs run at once, and spending limits for each product and month | Factory, Warp | 3 |
| Messages | Tells people in Slack or Teams that something waits for them, and takes the answer there | Factory, Warp | 3 |
| Factory as a tool | Start and follow runs from Claude Code or Codex through our own MCP server and API | [Warp](https://docs.warp.dev/factories/factory-mcp/) | 4 |
| Health of the factory | Standard telemetry export, and alerts when the engine, gateway or sandboxes fail | [Factory](https://docs.factory.com/enterprise/telemetry/index.md), Warp | 5 |
| Results | Cost for each merged change, human touches, reverted changes | [Warp](https://docs.warp.dev/factories/measure-and-improve/) | 6 |
| Benchmarks for the factory itself | Tests a new prompt, model or harness on past tasks before it is used | [Warp](https://docs.warp.dev/factories/benchmarks/) | 6 |

### Later, only if customers ask

- **Workers in a customer’s own network** that connect outwards to a control plane we host. [Warp’s worker](https://docs.warp.dev/factories/self-hosting/) shows the method. Our runner is one part with a clear border, so it can move out.
- **Automatic choice of model for each task**, and a second provider when the first one fails.
- **Mac and Windows machines** for iPhone and desktop apps.
- **Shared parts** that one factory definition takes from another.

### Where we already do more than their pages describe

- Warp says code in the sandbox can read [the harness’s own model key](https://docs.warp.dev/factories/security/). Ours sees only a temporary key with a budget.
- Warp calls its reviewer’s result [advice](https://docs.warp.dev/factories/how-factories-work/). Our gates stop the work, and an approval belongs to one exact version.
- Hidden tests, and a review of whether a live feature reached its goal, do not appear in the pages we read.

## Build order

Each step ends with a real run, not only tests. AgentRail’s own audit is the warning: three phases were complete in code, yet no real agent had ever run through them.

1. **Engine with a fake agent. Done on 28 December 2026.** It survived 124 kills in one run, one at each risky point, plus 45 at random moments. Nothing was lost and no effect was repeated.
2. **One live path.** Idea, PRD, plan, build, hidden tests, approval, merge, on the demo app, with Claude Code in OpenSandbox, all calls through the gateway, one read-only MCP server and a simple web app. Pass: 10 small features go through, with cost and human time recorded for each.
3. **Trust, and several services.** Stronger isolation, tool fingerprints, screenshots as evidence, contract checks and a shared test environment. Pass: the agent cannot read a planted key, 5 of 5 planted faults are blocked, and a breaking change ships across three real services without downtime.
4. **Front of the cycle.** Research is built since 31 December 2026, with a web search that is off by default. It has not yet run on real issues. Design is built too, with prototypes that a person opens and approves, and a comparison with what was built. It has not yet run with a real model. Mapping an existing product is built since 1 January 2027, and no real model has used it yet. Research and Design stages, with prototypes, and the first run for new and existing products. Pass: a product idea becomes an approved design without files being rewritten by hand, and an existing repository is mapped correctly.
5. **Back of the cycle.** Release and rollback are built, and nothing real has been deployed with them yet. Watching live faults and repairing them is built since 1 January 2027, and a repair goes live the same way. It is tested only with a pretend Sentry, GitHub and live product. Still to do: the goal check. Pass: a broken release rolls back by itself, and a live feature gets a keep, change or remove review from real usage.
6. **Learning factory.** Scorers, benchmarks, earned automatic approval, a second coding agent. Pass: a prompt or model change is accepted or rejected on benchmark results.

### Enterprise backlog

Not scheduled. The engine already records who decided what and when, which most of these build on.

- Single sign-on and user provisioning
- User roles, and rules such as “the author cannot approve”
- Audit export and data retention
- Several teams or customers on one installation
- Private networks and offline installation
- Stronger sandbox isolation, and several engine processes at once

### What carries over

| Existing piece | Decision |
| --- | --- |
| Feature contracts, hidden tests, goal check and their tests | Keep. They do not depend on SuperPlane |
| `demo-product` | Keep as the test product |
| `.superplane/`, `src/superplane/`, its setup guide and schema | Remove |
| AgentRail workflow in `product-kit/` | Remove. Our own gates replace it |

## Risks and decisions

**AgentRail is the closest competitor to this plan.** It is open source and shares much of this loop, including factory as code. Its roadmap puts code first and other kinds of work later. Among commercial products, Warp Factories is closest: stages, gates, harness and secrets are also defined as code, and it can run on your own servers. Your difference has to be the product half: research, design, and proof that a feature helped users.

| Risk | Response |
| --- | --- |
| Building too much before a real run | Step 2 comes before any extra stage |
| Agent platforms add these features themselves | Stay independent of any one agent. Own the contract, evidence and results |
| Cost per feature is too high | Show cost on every run and set a limit in the factory definition |
| Harmful text in an issue or web page steers an agent | No real keys in sandboxes, no open network, a person approves effects |

### Decisions

- **Decided:** build this blueprint, self-hosted first. It must handle any size and type of product, new or existing. Enterprise features go to the backlog. OpenSandbox for sandboxes, LiteLLM for all model and MCP calls, and a separate tool list for each stage. GitHub, Linear and Sentry are the first tools, in that order. The first server is Enrike’s Mac, on Kubernetes. The second product is linkding.
- **Open: open source or closed?** Not needed for step 2.
- **Open: name.** `factory` clashes with Factory’s and AgentRail’s commands.

## Method and limits

- **Builds on the earlier study** of [140 factories](https://claude.ai/artifact/9nkUnhsiRNqGMU1gHr8j6S). This round read design documents in AgentRail, shipmill, Fabro and OctopusGarden, plus published accounts from Stripe, Anthropic, OpenAI, StrongDM, Factory, Ramp and Cursor.
- **Not everything was read in full.** Stripe, OpenAI, Ramp and Cursor were read through search extracts and third-party summaries. Follow the links before relying on a detail.
- **Company figures are self-reported.** Nobody outside those companies has checked them.
- **Outside tools are tested only lightly.** The kill test found one trap: by default DBOS abandons a run after 100 restarts. We raised that limit. OpenSandbox and LiteLLM were tested on Docker with pretend services, not yet under load or with a real model.
- **Real runs so far are small.** Eight changes were merged into linkding with real models, on a Mac and on a server. None of them had approved goals or hidden tests. Real services must also let us look up whether an effect already happened; each adapter has to prove that.
