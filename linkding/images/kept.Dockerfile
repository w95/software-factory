# The sandbox for Kept: Node 24 and pnpm, and a PostgreSQL with pgvector for the tests (images/with-postgres).
# Its packages are not in here. The factory installs them from the lock file ("packages" in the product file, once there is a map).
# Made from examples/images/workspace.Dockerfile. What it brings in from outside: examples/images/README.md. Only pnpm has another version.
FROM node:24.24.0-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS node24

FROM factory/claude-code:2
USER root
# Beside the Node 22 of the base, which stays in /usr/local. The coding agent is a program of its own and needs neither.
COPY --from=node24 /usr/local/bin/node /opt/node24/bin/node
COPY --from=node24 /usr/local/lib/node_modules/npm /opt/node24/lib/node_modules/npm
RUN cd /opt/node24/bin && ln -s ../lib/node_modules/npm/bin/npm-cli.js npm && ln -s ../lib/node_modules/npm/bin/npx-cli.js npx
ENV PATH=/opt/node24/bin:$PATH
# The version that Kept names in "packageManager". When that changes, change it here too, and give the image a new number.
RUN npm install -g --no-audit --no-fund pnpm@10.32.1 && rm -rf /root/.npm
# PostgreSQL's own package source. Its archive, because the main one drops a version after a few months, and then this file could not be built again.
ADD --chmod=644 --checksum=sha256:0144068502a1eddd2a0280ede10ef607d1ec592ce819940991203941564e8e76 https://www.postgresql.org/media/keys/ACCC4CF8.asc /usr/share/keyrings/postgresql.asc
RUN echo "deb [signed-by=/usr/share/keyrings/postgresql.asc] https://apt-archive.postgresql.org/pub/repos/apt bookworm-pgdg-archive main" > /etc/apt/sources.list.d/postgresql.list \
  && apt-get update \
  && mkdir -p /etc/postgresql-common && echo "create_main_cluster = false" > /etc/postgresql-common/createcluster.conf \
  && apt-get install -y --no-install-recommends postgresql-17=17.12-1.pgdg12+1 postgresql-client-17=17.12-1.pgdg12+1 postgresql-17-pgvector=1.0.0-1.pgdg12+1 \
  && rm -rf /var/lib/apt/lists/*
# From the folder images/ of the factory. All other files that this can copy are the product's own.
COPY --from=factory --chmod=755 with-postgres /usr/local/bin/with-postgres
USER agent
# Otherwise pnpm fetches the version that "packageManager" names before every command, and a sandbox has no network. In a file, because Turborepo takes away variables that it does not know.
RUN mkdir -p ~/.config/pnpm && echo "manage-package-manager-versions=false" > ~/.config/pnpm/rc
WORKDIR /work
