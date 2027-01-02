import "./tidy.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { ADMIN, lab, sleep } from "./lab.ts";
import { answer, check, cleanRun, script } from "./crash-lab.ts";

// In its own file, so that CI can run it next to crash.test.ts instead of after it.
test("a run survives being killed at random moments", { skip: ADMIN ? false : "set DATABASE_URL to run this", timeout: 900_000 }, async (t) => {
  const clean = await cleanRun();
  let kills = 0;
  for (let round = 0; round < Number(process.env.RANDOM_RUNS ?? 5); round++) {
    const l = await lab({ script: { ...script, slow_ms: 400 } }); let on = true;
    try {
      await l.start("feature", "shop"); l.boot();
      // Longer than an engine needs to start, or a busy machine never gets any work done.
      const killer = (async () => { while (on) { await sleep(1400 + Math.random() * 1600); if (on) { l.kill(); kills++; } } })();
      const s = await l.drive(answer, { ms: 180_000 });
      on = false; await killer;
      assert.equal(s.state, "finished");
      await check(l, clean);
    } finally { on = false; await l.close(); }
  }
  assert.ok(kills >= 10, `only ${kills} kills`);
  t.diagnostic(`${kills} kills at random moments`);
});
