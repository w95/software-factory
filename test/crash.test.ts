import "./tidy.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { ADMIN, lab } from "./lab.ts";
import { answer, check, cleanRun, script } from "./crash-lab.ts";

test("a run survives being killed at every risky point, one after another", { skip: ADMIN ? false : "set DATABASE_URL to run this", timeout: 900_000 }, async (t) => {
  const clean = await cleanRun();
  const l = await lab({ script, crashes: true });
  try {
    await l.start("feature", "shop"); l.boot();
    assert.equal((await l.drive(answer, { ms: 600_000 })).state, "finished");
    const points = readFileSync(path.join(l.dir, "crashes.txt"), "utf8").trim().split("\n");
    assert.equal(l.starts(), points.length + 1);
    for (const kind of ["agent before", "agent after", "agent recorded", "gates after", "waiting", "decision sent", "decided", "effect before", "effect after", "effect recorded"]) assert.ok(points.some((p) => p.startsWith(kind)), kind);
    await check(l, clean);
    t.diagnostic(`${points.length} kills at ${points.length} different points`);
  } finally { await l.close(); }
});
