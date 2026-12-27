# Product kit

Copy these into the **product** repository, the one agents write code in.

| File | What it does | You must |
| --- | --- | --- |
| `factory-gates.yml` | Runs AgentRail's independent gate on every pull request | Move it to `.github/workflows/`, then point `runner-dockerfile` at your image |
| `scripts/factory/deploy-preview.sh` | Deploys one pull request and prints its address | Write the deploy commands |
| `AGENTS.factory.md` | Rules for the building agent | Add it to your `AGENTS.md` or `CLAUDE.md` |

Hidden scenarios never belong here. Agents can read everything in this repository.
