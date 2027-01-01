# The product as people use it. The workflow "deploy" builds it with the commit that goes live.
FROM node:22-bookworm-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=9090 DATA_DIR=/data
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY . .
# It runs as a user without any rights, and can write only to this folder and to /tmp.
RUN mkdir /data && chown 10001:10001 /data
ARG COMMIT=unknown
ENV COMMIT=$COMMIT
USER 10001:10001
EXPOSE 9090
CMD ["node", "src/server.mjs"]
