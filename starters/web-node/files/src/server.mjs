import { mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { handle } from "./app.mjs";

// Everything that must survive a new version goes into this folder.
mkdirSync(process.env.DATA_DIR || "data", { recursive: true });

const server = createServer(handle);
server.listen(Number(process.env.PORT || 9090), process.env.HOST || "127.0.0.1", () => {
  const { address, port } = server.address();
  console.log(`Listening on http://${address}:${port}`);
});

// A new version waits until this one has stopped.
for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, () => {
  server.close(() => process.exit(0));
  server.closeIdleConnections();
  setTimeout(() => process.exit(0), 5000).unref();
});
