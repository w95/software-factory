import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { handle } from "../src/app.mjs";

test("the product says that it works and which commit runs, and knows no other page", async (t) => {
  process.env.COMMIT = "0123456789abcdef0123456789abcdef01234567";
  const server = createServer(handle).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  const ask = (path) => fetch(`http://127.0.0.1:${server.address().port}${path}`);

  const health = await ask("/health?now");
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: "ok" });
  assert.deepEqual(await (await ask("/version")).json(), { commit: process.env.COMMIT });
  assert.equal((await ask("/no-such-page")).status, 404);
});
