# Software factory

This repository defines the factory as code. It runs around an **unmodified SuperPlane**: there is
no fork, and nothing here is copied from another factory.

```
BMAD ──► contract ──► SuperPlane builds ──► gates ──► person merges ──► release ──► goal check
 PRD,     features/     .superplane/        AgentRail                              PostHog
 design   + hidden                          + hidden                                  │
          scenarios/                          tests                                   │
   ▲                                                                                  │
   └────────────────────── opportunities and decisions ◄──────────────────────────────┘
```

| Folder | What it holds |
| --- | --- |
| `.superplane/` | Stages and automations that SuperPlane runs |
| `features/` | One contract per feature: acceptance criteria and the goal it must meet |
| `scenarios/` | Hidden acceptance tests. Building agents never see this repository |
| `product-kit/` | Files to copy into the product repository |
| `src/`, `bin/` | The two parts no project provided: hidden tests and the goal check |

## Try it now

Needs Node 22 or later. No accounts required.

```sh
npm ci
npm test
npm run validate
```

Then follow [docs/setup.md](docs/setup.md) to connect SuperPlane.

## Rules the factory keeps

1. **A person starts every task, merges every pull request, and makes every keep, change or remove decision.**
2. **Tests stay hidden.** Agents learn which criterion failed, never how it was tested.
3. **Not tested is never green.** A missing or stale preview fails the check.
4. **Decisions use fixed rules, not a model.** The same numbers give the same recommendation.

## Status

| Part | State |
| --- | --- |
| Hidden acceptance tests | Works, tested here |
| Goal check with PostHog | Works against a stand-in; not yet run on a real project |
| SuperPlane files | Match its published schema; not yet applied to a running SuperPlane |
| Feedback intake | Written; needs a real run |
| AgentRail gate | Workflow included; needs your runner image |
| Release rules, scoring of agent runs, browser tests | Not started |
