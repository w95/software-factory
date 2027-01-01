# An example of a sandbox image

`workspace.Dockerfile` is for a product in one repository with many packages (pnpm, Node 24) whose tests need a PostgreSQL. Nothing uses it by itself. To use it:

1. Copy it to `images/ID.Dockerfile` in your factory folder, and `with-postgres` to `images/`. ID is the component's name in the product file. Before the map, it is the name of the repository without its owner, in small letters.
2. Change the versions to those of your product.
3. Name the image in the product file, such as `factory/shop:1`: as `survey.image` before the map, or as `image` of the component after it.

The factory then builds it with `up` or `cluster up`, if there is no image of that name yet. So give a changed image a new number. A Dockerfile there sees the files of the product. `COPY --from=factory NAME` takes a file from `images/` instead, which needs Docker's BuildKit (buildx).

To try it by hand in this folder, without a product:

```sh
docker build -t factory/shop:1 --build-context factory=. -f workspace.Dockerfile .
```

## What it brings in

| What | Version | From |
| --- | --- | --- |
| The factory's own image, with Node 22, Python, Git, Chromium and the coding agent | `factory/claude-code:2` | this machine |
| Node, next to the other one and first in the path | 24.24.0 with npm 11.21.3 | `node:24.24.0-bookworm-slim` on Docker Hub, by its digest |
| pnpm | 10.34.11 | registry.npmjs.org |
| The key that signs PostgreSQL's packages | by its sha256 | www.postgresql.org |
| PostgreSQL and its client | 17.12 | apt-archive.postgresql.org |
| pgvector | 1.0.0 | apt-archive.postgresql.org |
| What these need: `postgresql-common`, `postgresql-client-common`, `libpq5`, `libpq-dev` | not fixed, the newest of the day | apt-archive.postgresql.org |
| What these need: `libllvm19`, `libjson-perl`, `ssl-cert`, `locales`, `libc-l10n` | not fixed, the newest of the day | deb.debian.org |

It is the archive of PostgreSQL's own package source, because the main one drops a version after a few months.

## A database for one command

`with-postgres COMMAND...` starts an empty PostgreSQL as the ordinary user, runs the command, ends with its code, and takes the database away, also when the command fails or is stopped. It adds about a second.

- `POSTGRES_PORT` (5432), `POSTGRES_USER` (test) and `POSTGRES_DB` (test) choose the port, the user and the name. The command also gets `PGHOST`, `PGPORT`, `PGUSER` and `PGDATABASE`.
- It listens on 127.0.0.1 only and asks for no password. So write the address without one: `postgres://test@127.0.0.1:5432/test`. A map with a password in an address goes back, because nobody can tell a real one from an invented one.
- The user may do everything in it, such as `CREATE EXTENSION vector`. Tables are for the tests or for "setup" to make, but "setup" has no database: each `with-postgres` starts with an empty one. Put both into one command: `with-postgres sh -c 'pnpm run migrate && pnpm -r --no-bail test'`.
- It ends with 125 if the database itself could not start, and says why.
- Only a stop that no program can catch (`kill -9`) leaves the database behind, until the sandbox is closed.

## pnpm without a network

- pnpm fetches the version that `packageManager` names before every command. Here this is switched off in `~/.config/pnpm/rc`, so the version of this image is used, whatever the product names. Make them the same.
- **With pnpm 12 this image does not work as it is.** It installs by itself before `pnpm test`, and it asks the registry how old each package is, even if all of them are there. Both failed without a network with 12.31.0. pnpm 11 was not tried.
- Turborepo gives its tasks only the variables that `turbo.json` names. If the tests need `DATABASE_URL` and it is not there, use `--env-mode=loose`.
