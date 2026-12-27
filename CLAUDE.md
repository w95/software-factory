# Software factory

Factory as code around an **unmodified SuperPlane**. Read `README.md` for the design and
`docs/handoff.md` for current state, decisions and next steps before changing anything.

## Commands

```sh
npm ci
npm test                 # 28 tests, no accounts or network needed
npm run validate         # contracts, hidden scenarios, SuperPlane files
node bin/factory.mjs --help
```

Run both `npm test` and `npm run validate` before saying a change is done.

## Rules

- Do not fork or patch SuperPlane. Extend it with automations and small scripts.
- A person starts every task, merges every pull request, and makes every keep, change or remove decision. Do not automate these.
- Never copy anything from `scenarios/`, or the output of `accept --detail`, into the product repository, a task, a pull request, a log or a building agent's prompt.
- "Could not test" must never produce a green status. Add a test for any new way to skip or fail.
- Recommendations use fixed rules in `src/outcome.mjs`, not a model.
- Unknown YAML fields are errors. Keep it that way when you add fields.
- Never write secrets to files. Names belong in `docs/setup.md`; values belong in SuperPlane.
- Keep SuperPlane step scripts to a few lines. Put logic in `src/superplane/`, where tests can reach it.

## Style

Plain Node 22 ES modules, no build step. `yaml` is the only runtime dependency; ask before adding another.
Tests use `node:test`. Docs use short, plain sentences.
