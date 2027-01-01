# __TITLE__

A web product in Node, without any package. It has no screen yet: the first change brings it.

```sh
npm start        # http://127.0.0.1:9090/health
npm test
```

- `src/app.mjs` answers requests, `src/server.mjs` starts the program, `test/` holds the tests.
- **Keep `/health` and `/version`.** The software factory asks them whether the product works and which commit runs.
- **What must survive a new version goes into the folder of the setting `DATA_DIR`.** Everything else is gone after a deployment, and live the program can write only there and to `/tmp`.
- **A file that changes stored data goes into `migrations/`.** The program applies it when it starts. Then the factory knows that it cannot simply go back to an older version.
- **A new setting** must also be named under `env` in the product file of the factory. Its value for the live product is set by a person, in the cluster.
- **Live it reaches no other service.** `deploy/README.md` says how a person opens that.
- Agents do not change `.github/workflows/`. What is in `deploy/` works only after a person installs it, so a change there alone changes nothing.
