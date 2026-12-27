# Set up the factory

Do these in order. Steps 1 to 3 need you, because they create accounts and secrets.

## 1. Run SuperPlane

You need a Linux machine with Docker, a hostname pointing to it, and ports 80 and 443 open. Each
task running at the same time needs 2 vCPUs, 8 GB of memory and 30 GB of disk. The
[single-VM guide](https://docs.superplane.com/self-hosting/single-vm/) does not cover macOS.

```sh
VERSION=v1.2.0   # the guide's example; pick a release and stay on it
curl -fsSL -o superplane-single-host.tar.gz \
  "https://github.com/superplanehq/superplane/releases/download/${VERSION}/superplane-single-host.tar.gz"
tar -xzf superplane-single-host.tar.gz && cd superplane && ./install.sh
```

Open `/setup` to create the owner account, then turn on the **factories** feature for your
organization. It is still marked experimental. SuperPlane's hosted version is a quicker way to try
the same files.

## 2. Create two private repositories

- **Factory:** this folder. Building agents must never have access to it. `.github/workflows/ci.yml` runs
  the tests on every change.
- **Product:** the code. Copy in `product-kit/` and complete the parts its README lists.

In the product repository, run AgentRail's own setup, which detects your stack:

```sh
npm i -g agentrail-factory
factory init --verify-only
factory baseline
```

Then add `scripts/factory/**` to `.factory/policy/protected-paths.txt`.

> AgentRail's command is also called `factory`. In this repository use `node bin/factory.mjs`.

## 3. Add the secrets in SuperPlane

| Secret | Values | Used by |
| --- | --- | --- |
| `factory-repo` | `FACTORY_REPO` (owner/name), `FACTORY_REPO_TOKEN` (read-only, this repository only), optional `FACTORY_REF` | Hidden tests, goal check |
| `factory-acceptance` | Names starting `ACCEPTANCE_`, for test accounts only | Hidden tests |
| `posthog` | `POSTHOG_API_KEY`, a personal key with only Query Read | Goal check |
| `preview-deploy` | Whatever `deploy-preview.sh` needs | Preview |

Connect GitHub in SuperPlane. If the connection is not named `github`, change the name in
`.superplane/automations/acceptance.yaml`.

## 4. Fill in `factory.config.yaml`

Set your preview hosts and PostHog project, then run `npm run validate`.

## 5. Apply the factory

```sh
npm install -g @superplane/cli
export SUPERPLANE_URL=https://superplane.example.com   # and SUPERPLANE_TOKEN
superplane workspace validate -f .superplane/main.yml
superplane workspace plan  -f .superplane/main.yml --workspace KEY --diff
superplane workspace apply -f .superplane/main.yml --workspace KEY
```

Read the plan before applying. Repositories and integrations are chosen in SuperPlane's settings and
are not part of these files, so write down what you choose.

## 6. Protect the product's main branch

In GitHub, require **`factory/acceptance`** and **`Factory gates`**, and one approving review. Without
this the checks inform people but block nothing.

## 7. Run the first feature

1. Install BMAD in the product repository with `npx bmad-method`. Use its analyst, product manager and
   UX designer to write the PRD and design. Commit them.
2. Copy `examples/features/shared-notes.yaml` to `features/<id>.yaml`. Measure the baseline now.
3. Write the hidden scenarios. Run `npm run validate`.
4. Create a SuperPlane task with the criteria, links to the PRD and design, and the line
   `Factory-Feature: <id>`.
5. Review and merge. Set `status: live` and `released_at`.
6. After the review period a task arrives in Backlog with a recommendation. Record your decision in the
   feature file.

## Known limits

- **Same-token risk.** Agents that can push to the product repository through the same GitHub App might
  also be able to set a commit status. Choose the expected source when you make the check required, and
  keep the human review.
- **Before and after is not proof.** The goal check cannot rule out other causes.
- **HTTP only.** Mark visual criteria `manual` for now.
