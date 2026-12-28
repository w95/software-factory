# Handover

Written 28 December 2026, at the end of the research and first build.

## Goal

Enrike wants his own full-scale software factory that covers the whole product cycle: research,
design, build, deployment, production and learning after release. The factory itself must be code.
This may become a startup; that is not settled.

## Decisions so far

| Decision | Why |
| --- | --- |
| SuperPlane is the base, unmodified | It reaches furthest from intake to incidents. It changes too fast to fork: 1,274 commits in 90 days |
| BMAD Method for research, PRD and design | Covers the front of the cycle. Runs in the coding tool, writes files |
| AgentRail in verify-only mode as a second gate | Independent of the builder; reads its rules from the base commit |
| PostHog for usage data | One tool for analytics, flags, experiments and surveys |
| Hidden scenarios live in this repository | Building agents can read the product repository, so tests there are not hidden |
| Open Factory Spec not used as a runtime | No confirmed runtime. Its scorer format is worth borrowing |

The full study is one folder up: `../software-factory-research.md`, `../software-factory-scorecard.csv`
and `../pdlc-journey-map.png`. It came from reading code and docs; none of the tools were run.

## State

| Part | State |
| --- | --- |
| Hidden acceptance tests, goal check, contracts | Built and tested with stand-ins |
| `.superplane/` files | Match SuperPlane's automation schema and stage rules. **Never applied to a live SuperPlane** |
| `main.yml` built-in automations (`@superplane/…`) | Written from SuperPlane's own `super.yml`. The server checks them only at `plan` |
| PostHog client | Follows the documented query API. **Never called for real** |
| Feedback intake | A prompt. Never run |
| Product kit | Preview script is a stub that fails on purpose |

## Next steps

1. **Git.** Done locally: repository created, CI workflow at `.github/workflows/ci.yml`, first commit made.
   Nothing is pushed. Ask before creating a GitHub repository or pushing.
2. **Ask Enrike.** Answered: a throwaway demo app, Node 22 with Docker, self-hosted SuperPlane.
3. **Set up the product repository.** Done locally in `../demo-product`: `GET /version`, a Docker preview
   script, `factory-gates.yml` in `.github/workflows/`, a Caddy proxy that gives previews
   `https://pr-<number>.<domain>`, and AgentRail's `.factory/` from `factory init --verify-only` (0.5.0).
   Nothing is pushed. The proxy was tested with local certificates only. AgentRail's baseline passed
   without isolation, inside a throwaway container; run `factory baseline --isolation docker` on the real
   host. The gates action is pinned to `v0.5.0` there; `product-kit/factory-gates.yml` still says `v0.3.0`.
   The proxy needs ports 80 and 443, which SuperPlane's installer also uses: give it its own machine or
   address.
4. **Connect SuperPlane** with `docs/setup.md`. Installed: SuperPlane `v1.2.0` at
   `https://superplane.solocorp.co`, in `/root/superplane` on the host, stock installer, runners 0 warm
   and 1 maximum. The host has 2 vCPUs and 4 GB of memory, below the guide's 8 GB for each runner, so
   expect agent runs to fail there. Still to do, by Enrike: create the owner account at `/setup`, turn on
   **factories**, create an API token, add the secrets, then run `validate` and `plan`. Fix what `plan`
   reports. Get his approval before `apply`. The preview proxy cannot share this host's ports 80 and 443.
5. **Run one feature end to end**, then ten small issues. Record cost and accepted pull requests.
6. **Then build**, in this order: release rules, scoring of agent runs, browser tests.

## Check first on a live SuperPlane

These are assumptions from reading its code:

- Step scripts share `$SUPERPLANE_TASK_DIR`, and the product checkout is at `repo/` in the working directory.
- `pull_request_updated` fires on opened, reopened and new commits, and skips drafts.
- `@superplane/pr-checks` accepts a commit status name (`factory/acceptance`) in `check_names`.
- `gh` is signed in during a workspace-level prompt step (feedback intake depends on it).
- `origin/HEAD` is set in the checkout (the preview step depends on it).
- The GitHub connection is named `github`.
- Docker and `curl` can be used inside a step, and a published port is reachable from the acceptance step
  (the demo product's preview depends on both).

## Facts that are easy to get wrong

- Verify rejects `task_enters_stage`. Use `pull_request_updated`.
- Custom stages do not support schedules. Done does not support workspace-level manual runs.
- The manifest covers the name, stages and automations only. Repositories and integrations are set in
  SuperPlane's settings and are rejected in the file.
- AgentRail's command is also called `factory`. Here, use `node bin/factory.mjs`.
- SuperPlane's `ee/` folder has a separate enterprise licence. The core is Apache 2.0.
- The code read was SuperPlane `0c79c9d8` (25 December 2026) and AgentRail `dfa0e8b4` (26 December 2026).
