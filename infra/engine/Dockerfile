# The engine as a container, for a server or a cluster. It holds no key and no agent.
# The new page is built apart, so its packages never reach the engine.
FROM node:24-bookworm-slim AS page
WORKDIR /ui
COPY ui/package.json ui/package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY ui .
RUN npm run build

FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /factory
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY src src
COPY infra/prices.json infra/prices.json
COPY examples examples
COPY --from=page /ui/dist ui/dist
# The engine runs as another user, so its files must be readable whatever their permissions were on this machine.
RUN chmod -R a+rX src examples infra ui
USER 1000
ENTRYPOINT ["node", "src/cli.ts"]
CMD ["serve"]
