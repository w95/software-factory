# Software factory

We are building our **own** software factory product from scratch. It covers the whole product cycle,
from research to learning after release, and the factory itself is defined as code.

**Read `docs/handoff.md` first, then `docs/blueprint.md`.**

## Direction

- Enrike approved the blueprint on 28 December 2026. Self-hosted first. Any size and type of product, new
  or existing. Enterprise features are backlog: do not build them until he asks.
- SuperPlane is **not** the base. Do not install, deploy, configure or extend it, or any other project's
  factory. Reuse their methods, not their products.

## Before you act

- Ask before you deploy anything, change a server, create an account, push, or add a dependency.
- Never merge into main without his word. Once the server's timer is on, a merge is a deployment.
- Work on one build step at a time. Stop at its pass test and show him the result.

## Rules for the product

- Agents never hold write credentials. Separate code applies approved work.
- An approval belongs to one exact version. For several services, it covers the exact set.
- "Could not check" is never a pass.
- Hidden scenarios never reach a building agent, its context, its logs or its pull requests.
- Agents never write knowledge. They may propose lessons; a person accepts them.
- Factory files hold names of secrets, never values. Sandboxes get no real key.
- Every model and MCP call goes through the gateway. MCP tools given to agents only read.
- At most two repair rounds, then a person decides.
- Prove each step with a real run, not only with fakes.

## Rules for the engine

- Workflow code must do the same thing on every replay: no clock, randomness or direct I/O outside `step()`.
- Every step can run twice. Look in the log first, and give each event a key that stays the same.
- An effect must be findable by its key after a crash (`Effector.lookup`). Without that, do not add it.
- If you change the order of steps, raise `ENGINE_VERSION`. Finish or stop old runs first.
- After any change in `src/engine/`, run the kill test: `npm test`.

## Commands

```sh
npm ci
npm run typecheck
npm run validate
npm run test:quick     # needs DATABASE_URL; about a minute
npm test               # adds the kill test; about five minutes
npm run test:live      # real Docker, sandboxes, gateway and Claude Code, pretend model; run after any change in src/runner/, also with FACTORY_VAULT=file
```
