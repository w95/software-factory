# Software factory

A factory that takes a product from research to learning after release. The factory itself is a folder
of files in git. Every stage runs the same loop:

**agent → fixed version → gates → a person approves that version → separate code applies it**

Done so far: the engine, Claude Code in a sandbox with its own budget, tests in a second sandbox, pull requests on
GitHub with CI results and merging, running in Kubernetes, and a web page to read, approve and start runs.
The design is in `docs/blueprint.md`, the exact state in `docs/handoff.md`.

## First real run

You need Node 22.18 or newer, Docker, and `ANTHROPIC_API_KEY` or `OPENROUTER_API_KEY` in `~/.software-factory/secrets.env`
(see `secrets.example.env`). `demo/` is a small factory for the product in `../demo-product`. One attempt may
cost at most $2 and a run asks you before it goes over $5; both limits are in `demo/factory.yaml`.

```sh
npm ci
npm run first-run
```

On a Mac you can also double-click `first-run.command`. It starts everything, checks your key, and asks for your answer after the plan and after the change. What it did
goes to `.factory/first-run/`, without keys. If it is interrupted, run it again and it goes on.

The same, by hand:

```sh
npm run factory -- up --root demo          # the first time builds the sandbox image
npm run factory -- serve --root demo       # leave this running; use a second terminal below

npm run factory -- start change --product demo --request "Show the current time as JSON at /time" --root demo
npm run factory -- status                  # shows what waits for you
npm run factory -- show RUN                # the plan or the change, with its evidence
npm run factory -- decide RUN approve --by you
```

The result is a commit on a new branch, `factory/RUN/app`, in `../demo-product`. Your open files and your own
branch are not touched. `npm run factory -- down` stops the containers.

Stop `serve` at any moment, even with `kill -9`, and start it again. The run carries on, and finished work is
not paid for twice. `serve --fake` uses a pretend agent, costs nothing and works with the `examples/` factory.

To stop one run, whatever it does, press "Stop this run" on its page or use `npm run factory -- stop RUN --by you`. The
agent is ended, its cost is counted, and its sandbox and key are closed. What is merged or open on GitHub stays as it is.

## Pull requests on GitHub

`linkding/` is a factory folder that works through pull requests. To use it:

1. Copy linkding to your account: GitHub > New repository > Import a repository, from `https://github.com/sissbruecker/linkding`.
   A private copy is fine. Never point the factory at the original.
2. Put your copy's name in `linkding/products/linkding.yaml`. Now it is `w95/linkding`.
3. Make the factory's own GitHub app. Your browser opens; you press **Create GitHub App**, and the key is saved for you.
   Then choose the repository it may work on, and run the command again to check.

```sh
npm run factory -- github-app --root linkding
npm run factory -- first-run --root linkding --request "..."     # guided, like the first run
```

Or by hand, with `up`, `serve` and `start` as above and `--root linkding`.

The factory opens the pull request before you approve, so that the CI system can test it. Then it waits for the checks
and passes a failure back to the agent, with the end of the log. It does the same with a conflict and with comments.
Only these count as a request: a comment on a line, a review that requests changes, and a comment that starts with
`/factory`. They must come from somebody who can write to the repository. Every repair is a new version that you
approve again. If somebody else pushes to the branch, the factory stops and asks.

**When a check fails**, the factory first looks who is to blame:

| What it finds | What it does |
| --- | --- |
| The same check fails on the main branch too | Asks you. The agent is not called |
| It failed for the first time | Runs it once more on GitHub, because it may be chance. `reruns: 0` to `3` for a component changes how often |
| It fails again | Sends the end of the log to the agent |
| GitHub does not answer | Waits and goes on by itself |

After the merge, the stage `after-merge` waits for the CI result of the main branch and asks you if it broke. If you answer
`retry` without words, the factory looks whether the problem is gone. With words, the agent works again.

**Who merges** is a setting, in `factory.yaml` for all products or in a product file for one:

```yaml
merge: { by: factory, method: squash }   # by: factory or person. method: squash, merge or rebase
```

With `factory`, your approval merges exactly the approved commit. With `person`, somebody presses the button on GitHub.
A change counts for new runs. GitHub's own branch rules stay active in both cases.

## Putting a change live

Your own pipeline deploys. The factory asks GitHub for a deployment of exactly the merged commit, looks whether that version answers, runs the hidden tests on it, and
goes back by itself if they fail. This is off until a product says where it is live and a pipeline has a stage for it:

```yaml
# products/shop.yaml, under the component
live:
  environment: production                # the name of the environment on GitHub
  url: https://shop.example.com          # where the factory looks. It can be an address inside the cluster
  public_url: https://shop.example.com   # what people open, and what the page links. Leave it out if there is none
  ready: /health                         # answers with 200 when it works
  version: { path: /version, json: commit }   # says which commit runs. Without "json", the whole answer is the commit
  minutes: 15                            # how long a deployment may take
  tests: hidden                          # or none
  values: { token: LIVE_SHOP_TOKEN }     # what the tests need there: a name from start.values, and the name of a secret
  data: ["migrations/**"]                # files that change stored data

# stages/live.yaml, in the pipeline after the stage that merges
id: live
output: release
per: phase
deploys: true
gates:
  - { id: live-version, check: live-version, level: block }
  - { id: live-tests, check: live-tests, level: block }
```

- **Your side:** a workflow with `on: deployment` that builds `github.event.deployment.sha`, puts it live, and reports `in_progress` and then `success` or `failure`.
  Its job must not make a second deployment: `environment: { name: production, deployment: false }`. An example is `linkding/deploy/deploy.yaml`.
- **The GitHub app** needs the permission Deployments, "Read and write". `npm run factory -- github-app` tells you if it is missing.
- **The secrets** begin with `LIVE_`, so no other key of the factory can be sent to a product by mistake. Use accounts that are only for tests. The tests run on what people use, and what they save stays there.
- **Your approval of the merge covers the deployment too.** The page says so there: where it goes live, and whether stored data changes.

| What happens | What the factory does |
| --- | --- |
| The version answers and the tests pass | It is live, and the run goes on |
| A test fails, or the wrong version answers | Goes back to the version from before, looks whether that one works, and asks what now |
| The pipeline failed and the old version still answers | Deploys nothing. Asks: `retry` or `stop` |
| The first release ever, or the change touches `data` | Does not go back by itself. Asks: `rollback` (if there is a version from before), `retry` or `stop` |
| Nobody can check the new version, for example because GitHub refuses the question | Waits. Then asks: `retry` (looks again and deploys nothing), `rollback` (if there is a version from before) or `stop`. The change is not blamed |
| Going back fails too | Writes "URGENT" to you, and tries again only when you say so |
| The merge brings along a change that was taken back before | Asks before it puts that live again |
| A newer version is live that already has the change | Only looks and tests |

Only one run at a time changes what is live. **While a run waits for your answer about a failed release, nothing else goes live for that component.** The page shows it on the project, under "Services".
Going back changes the program, never the main branch: the change is still in it, so repair it or take it out there.

## New packages

Agents have no internet, so a change that needs a library your product does not have yet goes like this:

1. The plan names the package and says what it is for.
2. The factory asks the registry whether it exists, chooses the version and shows you next to the plan what it brings along.
3. You approve the plan. The factory writes the package into your lists and lock file, and installs it for the agent, the tests and the reviewer.
4. After the build, the check `packages` compares the lists with what was approved. Any other package sends the change back.

Only step 2 and 3 reach the registry, in a sandbox that holds nothing but the lists of packages: no code, no key and no agent.
A component can get packages if its product file says how:

```yaml
packages:
  hosts: [pypi.org, files.pythonhosted.org]    # the only addresses that sandbox may reach
  files: [pyproject.toml, uv.lock]             # every file that lists packages, as a path from the component's folder
  lock: uv.lock
  add: uv add --no-sync {names}                # changes the files, installs nothing
  install: uv sync --locked --no-install-project   # must fail if the lock file does not fit
  folder: /opt/venv                            # where the packages are. The sandbox's user must be able to write there
```

For npm: `add: npm install --package-lock-only --ignore-scripts {names}`, `install: npm ci --ignore-scripts`, `folder: node_modules`.
The stages `plan` and `build` then need the gate `{ id: packages, check: packages, level: block }`. `validate` tells you if it is missing.
Packages can be added and given another version this way, not removed. A registry that asks for a login does not work yet.
The image does not have to be built again after a merge. The factory installs the difference once and keeps it.

## Internet addresses for one change

Sandboxes have no internet. If a change calls another service and cannot be built or tested without it:

1. The plan names each address, such as `api.example.com`, for one component, and says what it is for. Only exact public names are accepted: no `*`, IP address, port, path or name inside your network.
2. You see the addresses next to the approve button. If you approve the plan, exactly these open. Another list is another plan, and needs another approval.
3. They open for that component in that run only, for the agent, the tests and the reviewer. The agent could send anything there that it sees, also the product's code.
4. If the agent needs one that nobody approved, the call is refused, and it says so in its summary.

Hidden tests, prototypes, the comparison with a design, previews, the fetching of packages and the security scan do not get these addresses. No real key for them is ever in a sandbox. If the work needs one, see "Test keys" below.
In a cluster with gVisor only HTTPS (port 443) is open. Plain containers, as with `up`, open every port of an approved address.
In both, an approved name that leads to a private address is refused. `allow_hosts` in `factory.yaml` opens an address for every run, without a question.

### Test keys

Usually the builder writes a small stand-in for an outside service, and no key is needed. When a stand-in cannot show whether the change works,
the plan can ask for a **test key**. The sandbox holds only a placeholder. The factory adds the key on the way out, outside of the sandbox.

1. The plan names the key, its address, the header that carries it, the exact requests, such as `GET /v1/orders/*`, and how many of them one attempt or one run of the tests may send (200 if it says nothing, 1000 at most).
2. You see all of that next to the approve button, and whether the key is saved. If it is not, the work waits after your approval and tells you the command.
3. You save the key once, with its address. It asks you to confirm that it is a test key, and does not show what you type:

```sh
npm run factory -- keys set EXAMPLE_TEST_KEY --product shop --for api.example.com --cluster
npm run factory -- keys --product shop --cluster                          # names, addresses and dates, never values
npm run factory -- keys remove EXAMPLE_TEST_KEY --product shop --cluster
```

Only the builder of that component and its own test commands can use it. The reviewer, hidden tests, prototypes, previews, releases and package installation cannot.
The repair of a live fault and the runs of a trial never get a key, and a finished run that used one cannot be a task of a trial. If you stop a run, its keys are taken back at once.
Each request is checked against the approved list and written down, without its headers, its body and what comes after "?". The list is with the evidence of the run.

- **Never save a key with which real customers or real money can be reached.** The agent cannot read the key, but it can send the approved requests and sees the answers.
- It works only in a cluster with gVisor and with the vault. Elsewhere such a plan goes back to the planner.
- GitHub's checks have no key, so a test that calls the real service must skip itself when the variable is not set.
- The real product needs a key of its own, declared under `env` in the product file. The factory gives it none.
- **Not possible:** signed requests (as at AWS), a key in the address or the body, WebSockets, gRPC, programs that accept only one certificate, and Java, which has a list of its own of whom it trusts. For GraphQL all questions have one address, so the list of requests cannot tell them apart.
- An answer that holds the key is cut off. A service that hides its key in an answer in some unusual form, such as encrypted or inside a packed file, would not be noticed.

## Requirements and hidden tests

Before anything is planned, the stage `define` writes down what you will get, and you approve it:

- **The goal and one success measure**, with today's value if somebody knows it, the target, and when to look again. The factory does not measure it yet.
- **The requirements**, one sentence each, that somebody can check by using the product.
- **Hidden tests** for them: requests to the running product, and what must come back. The page shows them to you folded.

Every other agent gets the goal and the requirements, but not the tests, not even that a certain one exists. So an agent cannot build for the test
instead of for you. The check `hidden-tests` uses them twice:

1. **Before you approve**, it tries them on the product as it is today. Each test says from which step on it needs what you asked for. A test that fails before that
   step is broken, for example because it cannot make its own user. It goes back to the analyst, with the step and what the product answered. So do tests that all pass
   already, because they would notice nothing. Next to the approval you read for each test whether its preparation works and where it fails now.
2. **After the build**, it starts the changed product in a fresh sandbox without internet and runs them. If one fails, the builder is told only which
   requirement is not met, in the words you approved. You see the request, the answer and the product's log, and whether the failed step needs something new at all.
   If it does not, the change broke something that worked, or the test is wrong.

- **Do not repeat a hidden test in a hint** when you ask for changes. Your hint goes to the agent.
- **If the hidden test is wrong**, accept the change anyway: the check is `overridable`. Checks that waited because of it, such as the independent review, then run on the
  same version, and what they find counts. A test that could not run counts as not passed.
- **What a request cannot show**, such as the look of a page, is marked for you to check yourself.
- **With several phases**, a requirement that is not met yet only warns until the last one.

A pipeline needs `define` before `plan`, and the gate `{ id: hidden-tests, check: hidden-tests, level: overridable }` in both `define` and `build`. `validate`
tells you if something is missing. Without `define`, a pipeline works as before. The product file says how to start the product, for one component so far:

```yaml
start:
  command: python manage.py migrate && exec python manage.py runserver 127.0.0.1:9090   # stays in the foreground
  port: 9090
  ready: /health                     # answers with 200 when the product is ready
  seconds: 120                       # how long to wait for that
  values: { anna_token: anna-token } # made up, for the tests: {{anna_token}}. Never a real key
  about: There is one user, anna.    # what the analyst must know to write tests
```

**Name the values `WHO_KIND`**, such as `anna_token` and `anna_password`. If exactly one person lacks a kind that all the others have, `validate` prints a warning, because the analyst
would use a value that does not exist. It stops nothing. It compares names only, so it does **not** notice: a person whom only `about` or the command mentions, a kind that nobody has or that
two people lack, a value that is wrong, and names of another form, such as `annaToken` or `token_anna`.

## Research: what to do next

For when you do not know yet what to build. Start the path `discover`, and your request says where to look, for example "What do people miss most?".

1. **The researcher** reads the issues of the repositories that the product lists, and the product's own code and documents. If you turn it on for a product, it also searches the web. Its sandbox has no internet of its own.
2. **You get one to five problems**, in order. Every claim has a source and the exact words it rests on. Each problem also says what the code does about it today.
3. **The check `sources`** opens every source again, without the agent, and looks for those words. One that is missing sends the work back.
4. **You choose one** on the page, or with `factory decide RUN pick --choice P-2`. It goes on to `define` with its claims and sources. Nobody types it again.

**What the check proves:** the quoted words are in that source. **What it does not prove:** that they support the claim. Only you judge that, so the claim and the quote stand together.
It also cannot prove that nothing in the code solves the problem already. It proves that the quoted lines are in the code of the commit that was read.

A source is a GitHub issue, a comment on one, a file of the product, or a web page if the web is on for the product.

```yaml
# products/linkding.yaml: the only repositories that research may read
research: { repositories: [sissbruecker/linkding] }
```

To use it with GitHub:

1. On GitHub: Settings > Developer settings > Fine-grained tokens. Choose "Public repositories" and add no permissions. Such a token can only read what is public.
2. Save it, then read the texts of the tools. Agents will see them.

```sh
npm run factory -- keys set GITHUB_READ_TOKEN --root linkding    # on the server: ./server.command keys set GITHUB_READ_TOKEN
npm run factory -- tools --root linkding                         # on the server: ./server.command tools
npm run factory -- tools --root linkding --approve               # writes linkding/tools.lock.json. Commit it
npm run factory -- up --root linkding
```

Until then `discover` stops with a message that says what is missing. The other paths work as before.

**Whatever a tool returns was written by strangers.** The agents are told so, and the texts are marked wherever they appear. What really protects you does not depend on that:
the researcher's key reads only these repositories and only issues, the sandbox holds no GitHub token, no other agent has the tools, and nothing goes on before you chose.

### Search the web too

This is off. It uses Exa, a company that searches the web for agents. **Exa sees the search words and the addresses of the pages that are read.** The researcher knows your code, so its search words can say something about it.

```yaml
# products/linkding.yaml
research: { repositories: [sissbruecker/linkding], web: true }
```

Then read and approve the texts of the tools again (`tools`, then `tools --approve`), commit `tools.lock.json`, and run `up`. It works without a key, with a low limit that Exa does not publish.
For more, save a key from Exa with `keys set EXA_API_KEY`.

**What the gateway allows:** a search of at most 300 characters, and one page at a time, only at an address that a search in the same run gave. So a page cannot make the agent open an address with your code in it.
Search words are still free text: up to 300 characters of anything the agent knows could go out in each search. Leave the web off for code that nobody outside may hear about.

## Design: see it before it is built

The path `screens` in `linkding/` has a stage `design` between `define` and `plan`. The designer looks at your running product, draws every state that
people can meet, and makes a prototype that you can click. You approve it. The planner and the builder must follow it, and later the page shows "Approved" and "Built" side by side.

```yaml
# stages/design.yaml
id: design
role: designer
output: design
gates:
  - { id: prototype, check: prototype, level: block }
approval: always

# stages/build.yaml, after hidden-tests
  - { id: design-match, check: design-match, level: overridable }
```

- **What you approve** is one exact set of files. If one of them is missing or was changed, the factory says "could not check" and never "passed".
- **Every requirement needs a place:** a state, a way through the screens, or a reason why nobody sees it. A gap goes back to the designer.
- **`prototype`** opens each state in a browser without any network, follows each way through it and takes a picture of each state. A dead click, missing words, a script error or a request to another address goes back.
  What it finds about accessibility is only a remark, because the product may have the same already.
- **`design-match`** starts the changed product, goes to each state as a person would and takes the same pictures. The builder hears which state it could not reach and which words are missing.
  In a change with several phases it stops the work only in the last one. A state that no program can reach is marked "Please check yourself".
- **A program cannot judge how a screen looks.** That is your part. No score and no model pretends to do it.
- **It needs** a product with one component that says how to `start`, and an image with a browser: `FROM factory/claude-code:2`. The settings of `preview` count here too, because with them a product usually has its styles.

## Start a new product

For a product that does not exist yet. At the end of the first run, one working screen is live.

The factory cannot begin with an empty repository: there is no commit to start from, and neither agents nor the factory's GitHub app may write the workflows that test and deploy.
So the first code comes from a **starter**: a folder of plain files in `starters/` that a person reviewed. No agent writes it. There is one so far, `web-node`: a small web product in Node, without
any package. It starts, answers at `/health` and `/version`, has one test, the workflows for CI and for deployments, a Dockerfile that runs without root, and the files for the server. It has no screen: `/` answers 404.

1. **Give your factory folder the path `bootstrap`.** It is in `examples/new-product/`, which is a small factory folder of its own. For another folder, copy the files that it does not have yet from `stages/` and `roles/`, and add one line
   to the pipelines in `factory.yaml`. In `linkding/`, only this line is missing,
   but its builder is told how to run linkding's tests, so a folder of its own is the better place:

```yaml
bootstrap: [define, plan, build, ship, after-merge, live]
```

2. **Make the product:**

```sh
npm run factory -- new team-notes --title "Team notes" --repository owner/team-notes --root my-factory --into ../team-notes
```

   It writes `products/team-notes.yaml` into the factory folder and the first code into the folder of `--into`. It checks the names and the whole factory folder first, writes only where nothing is, and writes all of it or nothing.
   It sends nothing anywhere. If your factory folder cannot take the product, it names what is missing.
3. **Do what it prints,** in this order: read both, commit the product file, make an empty repository on GitHub, push the first code, let the factory's GitHub app work on it, set up its place on the server
   as `deploy/README.md` in the new code says, and set the values in the vault if there are any.
4. **Start the path `bootstrap`** with a request for one screen, on the page or with `factory start`. You approve the requirements, the plan and the merge. Then the factory puts it live and runs the hidden tests there.

Later changes can take the same path. What the first code promises is in its own `README.md`: stored data goes into the folder of the setting `DATA_DIR`, and a file that changes stored data goes into `migrations/`.

**To see a screen as a prototype before it is built,** add the stage `design` to your factory folder. `bootstrap` has none.

1. Copy `linkding/stages/design.yaml` into `stages/`.
2. Write `roles/designer.md`: who designs, and how your product should look. `linkding/roles/designer.md` is an example, but it describes linkding.
3. Add the gate `design-match` to `stages/build.yaml`, after `hidden-tests`, as "Design: see it before it is built" shows.
4. Add a path to the pipelines: `screens: [define, design, plan, build, ship, after-merge, live]`.

The starter's product needs nothing more for this: it says how to start, and the factory's own sandbox image has the browser. The loader accepts these files together. No run has tried them on a new product yet.

To let the factory also repair faults of the live product, see "Faults in the live product". Its path must then end with `live` too: `repair: [diagnose, fix, ship-fix, after-merge, live]`.

**Limits:**

- **The first release cannot go back by itself,** because there is no version from before. If it fails, the factory leaves it as it is and asks you: `retry` or `stop`.
- **A person pushes the first commit** and every later change of a workflow.
- There is a starter for Node only, and only for github.com.
- Hidden tests work with one component. So a factory folder with this path can hold only products with one component, and each needs `start`.
- Live, the product reaches no other service, and people cannot reach it from outside. Both are for you to open, see its `deploy/README.md`.
- If a file could not be written, nothing stays behind. If the computer itself stops in that moment, look whether both are there.
- **Not tried yet:** a real GitHub, a real server and a real model.

## Add a product that exists already

The factory first learns the product, and changes nothing in it. There is no branch, no pull request and no comment.

The path is in `examples/`. For another factory folder, copy `stages/survey.yaml` and `roles/surveyor.md` into it, and add `onboard: [survey]` to the pipelines in `factory.yaml`.

1. **Write a product file without components.** It says only what nobody can find out from the code:

```yaml
# products/shop.yaml
id: shop
title: Our shop
origin: existing
survey:
  repositories: [owner/shop, owner/shop-web]     # one or several
  hosts: [registry.npmjs.org]                    # the package registries that may be asked
  image: factory/shop:1                          # optional: a sandbox image with the tools that the product needs
  about: |                                       # optional: what the surveyor should know, in your own words, at most 2000 characters
    Treat it as one component.
    Run the tests with with-postgres.
# "requests" can stand here already, see "Requests" below. Everything else comes after the map.
```

2. **Start the path `onboard`** for it, on the page or with `factory start onboard --product shop`. Until there is a map, this is the only path that the product can take.
   The surveyor reads `about` as your words, and you see them again next to the map. They open no host and change no check. Write no password or key there.
3. **Read the map** and approve it, or ask for changes. It names the components, the contracts between them, the commands, the settings, the names of the secrets, and what the surveyor could not find out. Every fact stands next to the words of a file that show it.
4. **Get the product file:** `factory product RUN` prints it, made only from the map that you approved. `--write` puts it in place of the survey. Read it and commit it yourself. If your factory needs more than a map can tell, such as what research may read, the command names what is missing and ends with code 1.

**What is checked before you read it,** by the gate `map-tried` and without the agent:

- Every quote is in its file, in the commit that the agent saw.
- Every list of packages, lock file, Dockerfile, compose file and CI file belongs to a component or is left out with a reason.
- Every setting that the code reads is in the map.
- The packages of each component can be installed, in a sandbox that reaches only your registries and sees no code. Then its tests run once in a fresh sandbox, without a network and without a key.

Tests that fail do not stop the map. How many pass and which fail is the state you start from, and it stands next to your decision. A command that cannot run, that runs no test, or that does not say how many it ran, is "could not check" and never a pass. You can accept that, and then you know it.

**A repository with many packages** that share one lock file is usually one component with the path `.`. Its `packages.folder` is then `.` too, and the factory takes along the `node_modules` of every package. The tests of each package are counted on their own, also when Turborepo or `pnpm -r` mix their lines. A package whose test files could not be loaded, or that did not get to its end, counts as failed. One that says nothing about tests is named.

**Tests that need a database** can start one for themselves inside the sandbox, if the image has the program for it. `examples/images/` has an example with PostgreSQL 17, pgvector, Node 24 and pnpm, and says what it brings in.

**What it does not prove:** that a quote shows what the map says, that the start command and the other commands work, and that nothing was overlooked that has an unusual name. The release of the product is never filled in for you: the map only says whether a workflow runs on a deployment, whether the running product tells its commit, and where the migrations are.

**Limits:**

- Without `survey.image`, only products that need nothing but Node and Python can be tried. An image is made from the factory's own one, see `linkding/images/app.Dockerfile` and `examples/images/`. `up` and `cluster up` build it on the machine that they use, and read the product's repository for that. If that fails for a product without a map, they warn and go on, and `onboard` says why it cannot start. The next `up` tries again. For a product with a map, they stop.
- No database and no other service runs next to a component, unless the command starts it inside its own sandbox. Tests that need one fail, and the map shows that.
- Installed packages may have up to 400 MB when they are packed, which is about 1.5 GB of `node_modules`. Paths in `packages.files` cannot begin with a dot, so a workspace of Yarn that needs its `.yarnrc.yml` cannot be installed.
- Names of packages before each line are understood from Turborepo and `pnpm -r`. Other runners of workspaces are not.
- Settings are found by the usual ways to read them in JavaScript, Python, Go, Ruby and Java. Names that are put together while the program runs, that a library reads, or that only a shell script or a configuration file uses, are not.
- The count of tests is read from pytest, unittest, Node, Jest, Vitest, Playwright, Mocha, Cargo, Go, RSpec, Maven, PHPUnit and dotnet. With another program the check cannot tell, and a person decides.
- A map with something in it that looks like the value of a secret goes back, and no message repeats it. But what the agent wrote stays in the database and the evidence of your factory.

## Requests: what people ask for

The factory reads the GitHub issues of a product, puts the same ones together, and suggests what to do. You start the work: one click takes the group into a run, and nobody types it again.

```yaml
# products/linkding.yaml: read the issues of these repositories, and let the role "sorter" sort them
requests: { github: [sissbruecker/linkding], sorter: sorter }
```

It needs the token `GITHUB_READ_TOKEN` and an approved tool `list_issues`, both as for research, and a file `roles/sorter.md` with a small model, without tools. `budget_usd` there is the most for one batch of about 20 requests, and for one comparison.

- **Reading:** first all open issues, then about every ten minutes what changed. Names of people are not kept. Nothing is ever written to GitHub.
- **Sorting:** the model says for each request what kind it is, what people want in one line, whether it is the same as another one, and what it would do: a run, research, or nothing. It costs money, counts in the
  month and stands on the page "Metrics" as "Sorting requests". When the month has no room, sorting waits and the page says so. What could not be sorted twice is shown as it is.
- **Comparing:** after the sorting, the same model holds the finished lines against each other once more, and joins repeats that came at different times or in other words. It runs only when something is new, and each time it may cost `budget_usd` at most. "Not the same" always wins.
- **Built already:** if a finished, merged run of this factory did it, the request says so and names the run. "Probably" means that the model thinks so. Nothing is hidden or closed because of it. If the merge was undone later, the hint goes away.
- **The page "Requests"** shows the most wanted first, with links to the issues. "Start" lets you edit the words and choose the flow. "Not the same" takes one issue out of a group for good, and "Not now" hides a group.
- **Only the first agent** of the run reads what people wrote, marked as the words of strangers. The addresses of the issues stay out of commits, pull requests and messages: GitHub would show them in the other project.
- **Research** gets the list too: each group is one problem, the most wanted first.

```sh
npm run factory -- requests                     # what people asked for, the most wanted first
```

**The model can be wrong,** and an issue can try to steer it. Its answer can only sort the list. It starts nothing and has no tools, and you see every issue behind a group before you start.

## What checks a change before you see it

After the tests, `stages/build.yaml` runs more checks. To turn one off, delete its line. `level` says whether it can stop the work.

| Check | What it does | Stops the work |
| --- | --- | --- |
| `packages` | Compares the lists of packages with the approved plan | Always, for a package that nobody approved |
| `hidden-tests` | Starts the product and runs the tests that no builder has seen | When an approved requirement is not met. You can accept it anyway |
| `design-match` | Goes to every state of the approved design in the changed product | When a state is not there or lacks its words. You can accept it anyway |
| `tests-kept` | Finds tests that are gone, switched off or changed | Never. You see it above the change |
| `security-scan` | Looks for keys, unsafe packages and risky code with Gitleaks, OSV-Scanner and Opengrep | For serious problems that this change adds |
| `review` | A second agent with another model tries to break the change | Only with a test that fails, for a problem that matters in normal use |

- **The reviewer** is `roles/reviewer.md`: its instructions, model, budget and minutes. It sees the request, the plan and the code,
  and nothing that the first agent said.
- **A proof** is a new test file. The factory runs it in a clean sandbox: a control version must pass, the proof must fail twice.
  If the finding says that something broke, the proof must pass on the old code. If it says that something is missing, it must
  quote the request. Other findings are remarks for you. The product file says how to run one test file: `commands.proof`.
- **Proven but rare** problems do not stop the work. They are marked above the approve button. The reviewer says what is rare; a problem with
  the data of other users, or something that worked before, always stops the work.
- **`overridable`** means that you can accept a false alarm, after the agent had its tries.
- **If the reviewer cannot work**, for example because the model is away, the run goes on and the page says that nobody reviewed it.
- **If it is cut off** by its budget or its minutes, the factory uses what it saved until then. A proven problem still sends the change back. Otherwise the page warns, next to the
  approve button, which changed files it read and which not. The list of changed files comes from the change itself; which ones it read is the reviewer's own word.
- **A second round**, for reviews that are often cut off. With `rest: true` at the gate, a second reviewer reads only the files that the first one left. It gets the same budget and minutes again, so one review can
  cost the budget of the role twice. There is never a third round. If files are left even then, the page warns as above. It does not begin if the first round already proved a problem that sends the change back,
  or if it was cut off for another reason than its own money or time. The money for both is set aside before the review begins. If the month has no room for both, or the run would reach its own limit with
  the first one, there is only one round, and the page says so. `{ id: review, check: review, role: reviewer, level: overridable, rest: true }`
- **After a repair** the reviewer has to read only what is new, what changed and what nobody has read yet. It gets the whole change and is told to open other files that use the repaired ones.
  Problems that were proven before are tried first, with the same test and without a model: as long as one is still there, no reviewer is paid. Another request, task or reviewer starts again from nothing.
- **Three depths:** files about sign-in, permissions, data and migrations are read first, and again after every repair. Texts and styles come last, and leaving them out is only mentioned. Lock files,
  images and generated files are read by nobody, and the page names them. The program decides this by the names of the files. Where the names do not fit, the product file says it, for each component:

```yaml
review:
  deep: ["src/billing/**"]      # from the folder of the component
  light: ["src/texts/*.ts"]     # code is light only if you say so here
```

- **Models of other makers** go through OpenRouter, with their full names. They need `OPENROUTER_API_KEY` and a price in `infra/prices.json`.
  OpenRouter chooses which company runs the model, so your code goes there. Its account settings can limit that.

To choose the reviewer's model, compare a few on real changes to linkding with known mistakes. This costs money, at most `--max-usd`:

```sh
npm run factory -- review-bench --root linkding
```

A mistake counts only if the model's own test fails with the mistake and passes without it. A model that expects another correct answer
than the real change gave can count as missed, so read its file before you trust a miss. Results of each comparison get their own folder.

## The page

```sh
npm run page                           # builds the page, once and after each change in ui/; the container image does it by itself
npm run factory -- web                 # for the setup in Docker
npm run factory -- web --cluster       # for the setup in the cluster
```

It shows what waits for you, each run with its plan, change, tests and cost, and it starts new runs. The link has a key
in it: whoever has the link can approve and merge, so do not share it. Everybody who opens it answers under your name.
In a cluster with `FACTORY_PAGE_DOMAIN`, `FACTORY_ACCESS_TEAM` and `FACTORY_ACCESS_AUDIENCE` there is no such key: Cloudflare Access's login opens the page, and nothing else does.
Real logins come before anybody else uses it. The page itself holds no key of GitHub or of the model service.

New runs from the page use the factory folder as it was at the last `up`, `cluster up` or `start`.

What the factory has no data for yet, such as the chat, is made up and marked "Example".

**Metrics** shows what one merged pull request costs, by project and month: everything the models cost in that month, failed runs too, divided by what was
merged. Below it are the runs, how long they waited for you, the extra attempts, and every single model call. The costs and tokens are LiteLLM's own
numbers. The engine copies them about once a minute, so the page needs no key of the gateway. The server is not counted, and a merge that was undone later still counts.

"What became of each merge" shows next to each merge whether the main branch still has it: kept, undone, or not known. The engine looks at the main branch about
every five minutes. Undone means that a later commit says so in the words of Git or GitHub ("This reverts commit …" or "Reverts owner/repo#12"). A repair that only
replaces the change does not count.

### Claude as an operator

Claude can read the factory and start or stop runs over MCP, at `/mcp` of the page with the page's key as `Authorization: Bearer KEY`. It can never approve: every answer is pressed on the page.
Hidden tests are never shown there. In the cluster it needs a name and a login of its own; the steps are in [the handover](docs/handoff.md#claude-operates-the-factory-2-january-2027).

### Opening a change before you approve it

A change that waits for your approval can run, so that you try it first. Next to the approval, the page shows "Open preview". The address stops working
when you answer, when something changes, a day after its start, or an hour after the last visit. It never holds up the approval: if it does not start, the page says why.

- **Only that version** runs, in a sandbox of its own: no key, no data of yours, no internet. Two can be open at once; another one says so and can be opened later.
- **The product file says how**, for a product with one component. It uses `start`, and `preview` holds only what differs. Without `preview` there is none:

```yaml
start: { command: 'exec python manage.py runserver "${LISTEN:-127.0.0.1}:9090"', port: 9090, ready: /health, seconds: 120 }
preview:
  env: { LISTEN: 0.0.0.0, LD_CSRF_TRUSTED_ORIGINS: "{address}" }   # it must listen on every address. {address} becomes the preview's own
  about: Sign in as anna with anna-password.                       # shown next to the button
```

A design that waits for your approval opens in the same way. It needs nothing in the product file, because only the files of the prototype are served.

To try it on your machine, choose any long key and start three programs with the same settings:

```sh
export FACTORY_PREVIEW_URL='http://*.localhost:4500' FACTORY_PREVIEW_KEY=choose-a-long-word
node src/previews/proxy.ts                      # the way to the previews
npm run factory -- serve --root linkding        # the engine
npm run factory -- web                          # the page
```

In the cluster, each preview gets an address like `UUID.example.org`. That needs a domain only for previews, never one that the factory uses: they run code that nobody approved yet, and a
browser trusts names under one domain more than others. `cluster up` refuses anything else before it changes something. It needs, at Cloudflare:

1. A DNS record in the zone of that domain: name `*`, proxied, with the same target as the factory page's record.
2. SSL/TLS mode "Full (strict)" for that zone.
3. An origin certificate for `*.example.org`. It goes into `preview.crt` in the folder with your keys, and its key into `preview-certificate.key`.
4. An application of its own in Cloudflare Access for `*.example.org`, with the same people as the factory's page.

Then `preview.env` in the same folder turns previews on, and without it they are off. None of the three files belongs in Git:

```sh
FACTORY_PREVIEW_DOMAIN=example.org
FACTORY_PREVIEW_AUDIENCE=...     # the AUD tag of that application
```

They must be where `cluster up` runs. For a factory that deploys itself, that is on the server.

## Faults in the live product

The factory can watch what breaks in a live product, and repair it without anybody having to describe the problem.

1. **It looks** for unresolved errors in Sentry every five minutes, and at the live address of the product every minute. Each fault has one line on the page Faults.
2. **You press "Find the cause"**, or use `factory faults start ID`. An agent reads the report and the code, and writes a test that repeats the fault.
3. **The check `repeats-fault`** runs this test itself on the main branch. It has to fail twice, with the exception that the live product reported. The same test without the fault has to pass.
4. **You approve the plan.** The cause, the test and its output stand next to it. If nothing repeats the fault, you are asked what to do. The factory does not build on a guess.
5. **Another agent repairs it.** The check `fault-gone` puts the approved test in place, whatever the agent made of it, and needs it to pass. Then come the usual checks, the pull request and your approval.
   If the product is put live by the factory, the repair goes the same way: the same stage, the same look at the live product, and back by itself if it fails.
6. **The line says "fix merged"**, and "fixed" only when that version is live. If the fault is seen again on a version with the repair, it says "came back".

```yaml
# The product file
watch:
  sentry: { url: https://sentry.io, organization: NAME, project: NAME, environment: production, secret: SENTRY_READ_TOKEN }
  at_least: { events: 1, users: 0 }   # below this a fault waits
  starts: person                      # "factory": starts by itself, one repair at a time. You still approve the plan and the merge
```

For an account in Europe the address is `https://de.sentry.io`. The product also needs a pipeline with both checks, such as `repair` in `linkding/`, and a command `proof` that runs one test file.
In Sentry, make a token for an internal integration that may only read issues and events, and save it with `keys set SENTRY_READ_TOKEN`.

**What strangers wrote.** An error message can hold anything that a visitor typed. Only the first agent reads it, marked as such. The title of the run has only the type of the exception and the place in the code.
The builder, the checks, commits, pull requests and Slack never get it, and a diagnosis that copies eight words of it in a row is refused.
For the same reason a repair can never ask for an internet address. The check refuses such a plan, and you cannot override that.

**What is not kept:** the person, addresses, headers, cookies, what was sent, and the values of variables are dropped before anything is saved. In the message itself, emails, tokens and long numbers are blanked.
**A name in the middle of a sentence cannot be recognised**, so the message can still hold one. It stands on the page and in the database of the factory, and the first agent's model reads it.

**What the checks do not prove:** a test could raise the exception itself instead of finding it. Read the test before you approve. The factory only reads from Sentry, so you resolve an issue there yourself.
**"Fixed" and the live address** need `live` in the product file and a stage that puts changes live, see "Putting a change live". Without them a fault stays at "fix merged", and no address is watched.
If another path of a watched product has such a stage, `repair` must have it too, or the files are refused.

**No hidden test runs on a live repair**, because a repair has no requirements. The factory looks at the version and at the ready path, and the run says that `live-tests` tried nothing. The test of the fault ran before the merge.

**If a repair was taken back or not put live**, and a later change of another run brings it along, the fault still says "fix merged". Look at the live version yourself then.

## Messages

The factory tells you in Slack when a run waits for you, when it failed and when it finished. Approving stays on the page: the message has a link to it.

1. Make a Slack app of your own at https://api.slack.com/apps ("From a manifest") with this:
   ```json
   {"display_information":{"name":"Software factory"},"features":{"bot_user":{"display_name":"Software factory","always_online":false}},"oauth_config":{"scopes":{"bot":["chat:write","channels:history","groups:history"]}},"settings":{"org_deploy_enabled":false,"socket_mode_enabled":false,"token_rotation_enabled":false}}
   ```
2. Install it in your workspace, make a channel for it, and add the app there with `/invite @Software factory`.
3. Save the bot token (it starts with `xoxb-`) and the channel's ID, which is at the bottom of the channel's details:

```sh
npm run factory -- keys set SLACK_BOT_TOKEN     # --cluster for the vault in the cluster
npm run factory -- keys set SLACK_CHANNEL
npm run factory -- messages --test              # sends one message and looks for it
npm run factory -- messages                     # the last messages, and why one was not sent
```

They are used after the next `up` or `cluster up`. Without them the factory works as before and sends nothing. `keys remove` of both turns messages off.
A new fault in a live product gets one message, and one more if it comes back.
A message holds the title of the request, the product, the cost and links. What agents, tests or GitHub wrote stays on the page.

## Kubernetes

Turn on Kubernetes in OrbStack's settings, then:

```sh
npm run factory -- cluster up --root linkding          # also run this after changing a key
npm run factory -- status --cluster                    # --cluster works with every command about runs
npm run factory -- cluster down                        # keeps the database and the evidence
```

The engine then runs all the time and starts again by itself. `--context NAME` chooses another cluster; without it only
`orbstack` is used, never the cluster your `kubectl` points at. The cluster works with repositories on GitHub, not with
folders on your machine, so `demo/` stays in Docker. `FACTORY_SANDBOX_CPU` and `FACTORY_SANDBOX_MEMORY` set the size of
a sandbox (default 2 and 4Gi).

Sandboxes in a cluster run in [gVisor](https://gvisor.dev), which gives each of them a kernel of its own. `cluster up` checks that it works and
stops if it does not. On a k3s server, install it once with `infra/server/gvisor.sh`. A cluster that cannot have it, such as OrbStack's, needs
`FACTORY_ISOLATION=container`: its sandboxes then share the machine's kernel, as they do in Docker.

## Several runs at once

Start as many runs as you like. The factory works on as many as fit the limits, and the rest waits its turn. A run that waits for you or for
CI takes no place. The limits are under `limits` in `factory.yaml` and count for all runs together:

| Setting | Meaning | Without it |
| --- | --- | --- |
| `max_sandboxes` | Sandboxes that work at once | 3 |
| `max_product_sandboxes` | The same for one product, so that it cannot take every place | No own limit |
| `max_month_usd` | Dollars from the first of the month, UTC | No limit |
| `max_product_month_usd` | The same for one product | No limit |

`up` and `cluster up` put them in force, also for runs that are already going. Before work starts, its full budget is set aside, so several
attempts cannot spend the same last dollars. If a month has no room, the run asks you, and goes on by itself when there is room again.
A run counts with what its log says or with what the gateway counted for it, whichever is more. So an attempt that was lost in a restart still counts.
`status` and the page show what is in use.

## Is a new version of a role better?

Do not guess: let both versions do old, merged work again, and compare.

```sh
npm run factory -- trial start --root linkding --role builder --with new-builder.md --product linkding --max-usd 20 --times 3
npm run factory -- trial show                     # all trials; with a name: that one
npm run factory -- trial accept trial-1a2b3c4d --by Ada
```

`start` first says which old runs it repeats and which it leaves out and why, how many runs that makes, and the most it can cost. It starts only after you type
"yes", or with `--yes`. The trial **spends real money**. It merges nothing, opens no pull request, asks nobody, and waits while other work needs the places.

- **What can be measured:** the role that writes the change and the role that plans it, because hidden tests can judge them. For models of the reviewer there is `review-bench`.
- **Which old runs fit:** merged, with approved hidden tests, one component and one part in the plan. Each starts from the same commit as the old run.
  A run with an approved design is left out, because hidden tests cannot judge screens. A product that is not mapped yet has nothing to repeat.
- **Internet:** nobody approves the plan of a trial. So both versions can open only the addresses that you approved for the old run, besides `allow_hosts`. Any other address that a
  plan asks for stays closed, and the result names it. New packages follow the same rule, but there the plan goes back to the planner.
- **What it leaves alone:** requests, previews and the live product. A trial never deploys.
- **The rule is saved before the first run** and does not change. The new version is accepted if it completes more runs, or as many for at least 10% less money, and if luck
  alone would give that with a chance of at most 10%. If it completes fewer, it is refused. A gain that luck could explain is refused too; more repeats may settle it.
- **A run without a result**, for example because a check broke, means "not measured" for the whole trial, never a loss or a win. The other runs then stop, to save money.
- **Few tasks say little** about other kinds of work. With fewer than ten tasks the verdict says so.

`accept` works only after the verdict "accepted". It writes the tested text into the folder's `roles/` and your name into `trials.json`. You commit both.
`validate`, `up` and `cluster up` remind you of a role that changed without a trial. They never stop because of it.

The page shows the trials under **Agents**. Under **Metrics** their money is part of the month, but not of the price of a merge.

## The gateway

Agents reach models and MCP tools only through the gateway. It holds the real keys, counts the cost and stops an attempt at its budget.
The gateway is LiteLLM. `up` and `cluster up` start it.

- **A monthly limit** for all runs together: `max_month_usd`, see "Several runs at once".
- **A backup.** With both `ANTHROPIC_API_KEY` and `OPENROUTER_API_KEY`, OpenRouter answers the Claude calls that Anthropic does not.
- **Approved tools.** Agents see an MCP tool only after you approved its text. `npm run factory -- tools --root FOLDER` shows what is new or
  changed, and `--approve` saves it in `tools.lock.json`. If a server changes a text later, agents still see the approved one.
- **A page** with every call and its cost: http://localhost:4010/ui in Docker. The user is `admin`, the password is in `~/.software-factory/gateway.key`.

It needs about 1 GB of memory and about a minute to start.

## The keys

The keys of services are in a vault, OpenBao. You write them once in `~/.software-factory/secrets.env`, and the first `up` or `cluster up` copies them into it.

```sh
npm run factory -- keys                       # names, versions and dates, never values. --cluster for the one in the cluster
npm run factory -- keys set ANTHROPIC_API_KEY # asks for the value and does not show it
npm run factory -- keys remove NAME

FACTORY_VAULT=file npm run factory -- up --root linkding                  # without the vault, with the values in the file. =openbao goes back to it
```

A choice with `FACTORY_VAULT` stays until you make another one. After a change, use `up` or `cluster up` again. Do not do that while a run is working.

- **Each name is copied once**, also the key of the GitHub app. After that the vault decides, and `up` tells you when a file has another value.
  The files stay as they are. You can delete `github-app.json` and the values in `secrets.env` once `keys` shows every name. Then the vaults and their
  backups are the only copies, and `FACTORY_VAULT=file` works only after you write the values again.
- **The engine can only read.** In the cluster it shows its Kubernetes identity, so no password for the vault is stored there. Agents cannot reach the vault.
- **Old values are kept** by the vault, the last ten of each key. See them on its page: http://localhost:8210/ui in Docker. The user is `admin`, the
  password is in `~/.software-factory/vault-admin.key`, the method is "Username".
- **Every read is written down**, with who and when and without the value: `docker logs factory-openbao`, or
  `kubectl --context orbstack logs -n factory deploy/openbao`. This log is gone when the container is replaced.
- **Keep a copy of `~/.software-factory/vault.key`** in another safe place, not next to a backup of the database. Without it nobody can read the vault's data.
- Docker and the cluster have a vault each, in their own database.

## Folders

| Folder | What it holds |
| --- | --- |
| `examples/` | A complete factory folder with two products: `notes` (one component) and `shop` (five services) |
| `src/engine/` | Loads the folder, runs stages, saves events, waits for people |
| `examples/new-product/` | A small factory folder with the path `bootstrap`, the first run of a new product |
| `starters/` | The first code of a new product, for `factory new`. No agent writes it |
| `demo/` | A small factory for the first real runs |
| `linkding/` | The second product: an open source bookmark manager, through pull requests |
| `src/git-host/` | GitHub: the app, pull requests, CI results, merging |
| `src/releases/` | Putting a merged change live, looking at it there, and going back |
| `src/web/` | Serves the page and its data, and takes answers |
| `ui/` | The page itself, with its own packages |
| `src/undone/` | Looks whether the main branch still has each merge |
| `src/trials/` | Compares two versions of a role on old work |
| `src/messages/` | Messages to you, in Slack |
| `src/requests/` | Reads what people ask for, sorts it, and gives it to a run |
| `src/faults/` | Watches live products, and starts the repair of what broke |
| `src/cluster.ts` | Puts the factory into a Kubernetes cluster |
| `src/runner/` | Runs one attempt: sandbox, harness, gateway key, evidence, and the checks that need a sandbox |
| `infra/` | The containers on your machine, the cluster files, and the images |
| `infra/scanners/` | The image with the security scanners, at fixed versions |
| `src/quality/` | The map of an existing product, problems from research, requirements, designs, hidden tests, feature contracts, goal check |
| `src/fake/` | The pretend agent and outside world, for tests |
| `test/` | `crash.test.ts` kills the engine at every risky point, `crash-random.test.ts` at random moments |

## Tests

`npm test` needs `DATABASE_URL`, the address of any Postgres you can create databases in; without it the engine tests are skipped. It creates and removes its own
databases, and takes about seven minutes. `npm run test:quick` leaves out the kill test. GitHub's check runs the same files in four shards at once, see `ci.yml`.

`npm run test:live` runs the whole path with real containers and real Claude Code. Only the model's answers are
pretend, so it costs nothing. It uses its own containers and takes about six minutes.
`FACTORY_VAULT=file` tests it without the vault.
`test/live/cluster.test.ts` does the same in a cluster, with a pretend GitHub. It needs `FACTORY_TEST_CLUSTER`.
