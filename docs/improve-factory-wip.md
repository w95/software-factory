# Work in progress: improve the factory from measured results

Notes for whoever goes on with the branch `improve-factory`. Delete this file before the branch is pushed.

## State

- **Done:** the code and the other local branches were read, and the design below was settled. The five changes to the first design
  (queue, broken checks, own budget, left-out runs, outside addresses) were sent to the coordinator, who agreed.
- **Half done:** nothing. No product code is written yet.
- **Checked:** `npm run typecheck` passed on the unchanged code. No other check or test was run.
- **Next:** part A, then the engine, commands, page, tests and documents of part B, in the order below.

Limits of the task: no push, merge, deployment or new dependency. No real model. No `test:live` without asking. One test file at a time.
`ENGINE_VERSION` stays `engine-3`, so the steps of normal runs must not change. Nothing made for one product in `src/`.
Tests need a throwaway Postgres of your own (`postgres:16-alpine`) and `DATABASE_URL`. `ui/node_modules` was installed in this worktree.

## Part A: what became of each merge (`src/undone/`)

- Merges come from the log: `effect.applied` with `effect: "merge"`. `result.merged_as` is the merge commit, `result.url` has owner, repository and number.
- A new method in `Repos` fetches once and gives the first-parent log of the main branch after each merge commit, oldest first. For a merge
  commit it includes the texts and ids of the commits that it brought in. A commit that is not in the main branch's history: not known.
- A change is undone if a later entry reverts it and that entry is not itself undone (recursive, so a revert of a revert counts as kept).
  Only at the start of a line: `This reverts commit SHA` (7 to 40 digits, prefix is enough) or `Reverts OWNER/REPO#N` with this very repository, any case.
  An entry's own number comes from `(#N)` at the end of its first line or from `Merge pull request #N from`. Inside one entry, drop a
  commit's claim if another commit of the same entry reverts that commit.
- Tables, added to the schema in `store.ts`: `factory.undone`, one row for each merge that was looked at (run, event key, the undoing commit or null, its time),
  and one row for each repository with the time of the last look. No row means "not known", never "kept".
- The reader is a loop like `src/costs/reader.ts`, started next to it in `serve` of `cli.ts`, about every 5 minutes. Git away: say it once, save nothing, go on.
- Page: one row per merge on Metrics (cost, waiting, extra attempts, kept / undone / not known), sent with `/data/costs/MONTH`. Reuse `runCost` in
  `src/web/costs.ts`. Further merges of the same run must not repeat its cost as if it were new.

## Part B: trials (`src/trials/`)

**Which role.** Look at the pipelines that have a stage per component with the gate `hidden-tests`. Its role can be measured (builds again), and so can the role of the
stage that outputs the plan (plans again, then builds). Any other role is refused with a reason; for a role of a gate, name `review-bench`.

**Which tasks.** Runs of the product with a merge and `run.ended`, approved requirements with hidden tests, one component, one phase. Leave out, with the reason:
a person overrode a failed check of the change stage, a command or `start` that a gate needs is missing in the old product file, no `base` in the first build.
Base commit: `body.base` of the run's first build. Artifacts: the last `agent.finished` of each stage before the change, checked against the approval.

**The definition of a trial run.** The factory folder in force, with the product file of the old run. One pipeline named `trial`, a name that `loadDefinition`
must refuse. Copies of the stages: no effects, `approval: never`, no `repairs`, no gate with a role, no `pull-request` or `main-branch` gate, `hidden-tests` at level `block`.
`trial: { id, role, arm, task, max_usd, rule, seeds }`, where `seeds` names event keys and hashes in the old run's log. Hidden tests are never copied into the definition.
The component gets `at: { commit, packages }`.

- `Repos.head` returns `at.commit` after refreshing the copy, and fails if that commit is not there. The cache in `runner/sources.ts` needs the commit in its key.
- `readPlan` adds a problem for a package that is not in `at.packages`. `packagesCheck` then fetches nothing.
- `loadDefinition(root, swap?)` takes another text for one role file (`--with`). Fingerprint: `hashOf` of text, harness, model, budget, minutes and tools.

**Engine, only if `ctx.d.trial`:**

1. `person()`: a step writes `trial.over` under the key `trial:over` (`measured`, `why`, `reason`) and answers "stop". "blocked" means measured and failed. Everything else means not measured.
2. `produce()`: before the step `learn`, a blocking result with the outcome "error" or with `ask` ends the run as not measured. So does an agent's error, except
   those that are the agent's own: not finished in N minutes, the budget for one attempt used up, changed nothing, `result.json` missing or not valid. No `learn` for trials.
3. `workFn()`: a step before `reserve` gives the place back while real work (priority 0) is in the queue and its product has a free place. Ask the table of DBOS and leave this
   work itself out of the count. Reason: DBOS honours the priority only inside one product and visits products in random order.
4. In the step `reserve`, before an agent's attempt: no more attempts once the trial's runs together have spent `max_usd`.
5. `queued()`: `priority: 10` in `enqueueOptions`. Waiting for GitHub ends after about 60 looks as not measured. Giving way does not count as a look.
6. `runFn()`: a step reads the seeds from the old run's log into `earlier`. Rebuild the chosen problem with `chosenProblem`. A new plan with more than one phase is not measured.

**Tables:** `factory.trials` (id, body with the rule, time) and `factory.trial_runs` (run, trial, task, arm). Save trial, definitions and runs in one transaction, and do not `publish`.
`dueMessages` and `runsWithFailure` leave out runs in `trial_runs`.

**Result of a run, from its log:** done only if it finished and its last round of checks has `hidden-tests` passed. An exception is not measured.
Cost: `agent.finished` and `gate.result`. Minutes of work: from `work.started` to the event that its topic names.

**Verdict, a pure function, with the rule stored before the first run:** not measured if any task lacks a result on either side. Refused if "new" completes fewer, or if neither
side completes anything. Accepted if it completes more, or as many for at least 10% less money (and "now" cost more than zero). Otherwise refused, no measured gain. Fewer than 10 tasks: say that the sample is small.

**Commands:** `trial start --role --with --product --max-usd [--tasks a,b]`, `trial show [ID]`, `trial accept ID --by`. Start prints tasks, left-out runs with reasons, number of runs and the highest possible cost:
the smaller of (runs x (repair rounds + 1) x budget) and (max_usd + attempts that can go on at once x largest budget). Refuse if the role is unchanged. Accept writes `trials.json` in the factory folder.
Add `trial` to `server.command`. `validate`, `up` and `cluster up` name each measurable role that differs from its accepted fingerprint or has none, and never stop because of it.

**Page:** keep trial runs out of `seen` in `liveOf` and out of the runs, merges and checks in `monthCosts`. Show their money in the month as its own amount, not in `other`. In the ledger they are
called "Trial of ROLE (new) on RUN". A section "Trials" on Agents: verdict, reason, table of tasks.

**Tests:** new files such as `test/undone.test.ts` and `test/trials.test.ts`, also in `test:quick`. The pretend agent returns no `base`, so the trial tests need a worker of their own.
Cases: better, worse, equal, equal but 10% cheaper, broken check, money limit, engine killed during a trial, no effect, question, message or lesson, real work overtaking, packages of a planner,
rule fixed before the start, a normal run that began on the old code. Undone: by commit, by number, revert of a revert, somebody else's "Reverts", Git away.
After the engine changes: `test/crash.test.ts` and `test/crash-random.test.ts`. Then short sections in `README.md` and `docs/handoff.md`.

## Overlaps with local branches that are not merged

- `requests`: engine, store, types, cli, system, git.ts, pull-requests, web, ui.
- `deploy-rollback`: engine, store (`dueMessages`), types, definition, cli, git.ts, messages, web, ui, README, handover.
- `claude/project-thread-wgewgf` (addresses approved with the plan): checks (`readPlan`), engine, packages. A trial may open only the addresses approved for the old run.
- `design-stage`: definition, engine, checks, types, runner, web, ui. An approved design must be a seed too.
- `review-says-what-it-covered`: ledger, runner, review. `product-values-warning`: `validate` in cli, definition.
