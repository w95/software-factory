import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { ADMIN, lab, yes } from "./lab.ts";

const db = { skip: ADMIN ? false : "set DATABASE_URL to run this", timeout: 120_000 };
/**
 * Three runs that an engine from before 1 January 2027 left waiting, with the steps that it had written down. "broken" has a check that cannot
 * run, which that engine gave to the builder twice. "repaired" and "halted" had one repair and wait for an approval. An engine of the same
 * ENGINE_VERSION must be able to go on with them.
 */
async function old(script: object = {}) {
  const l = await lab({ script, faultMs: 0 }); l.boot();
  // The new engine makes its tables first.
  for (;;) { try { if (await l.store.engineRuns() && (await l.store.pool.query("SELECT 1 FROM dbos.queues LIMIT 1")).rowCount) break; } catch { /* not yet */ } await new Promise((r) => setTimeout(r, 50)); }
  await l.stop();
  const tables = JSON.parse(gunzipSync(readFileSync(path.join(import.meta.dirname, "fixtures/engine-3.json.gz"))).toString()) as Record<string, object[]>;
  for (const [name, rows] of Object.entries(tables)) await l.store.pool.query(`INSERT INTO ${name} SELECT * FROM jsonb_populate_recordset(NULL::${name}, $1::jsonb)`, [JSON.stringify(rows)]);
  await l.store.pool.query("SELECT setval('factory.events_seq_seq', (SELECT max(seq) FROM factory.events))");
  return l;
}
test("an engine goes on with runs that an older one left behind, and does nothing twice", db, async () => {
  const l = await old();
  try {
    const before = await Promise.all(["broken", "repaired"].map((r) => l.store.events(r))); l.boot();
    const s = await l.drive((w) => ({ decision: w.why === "blocked" ? "override" : "approve" }), { run: "broken" }); assert.equal(s.state, "finished", s.detail);
    const other = await l.drive(yes, { run: "repaired" }); assert.equal(other.state, "finished", other.detail);
    assert.deepEqual(l.calls(), [], "every agent had finished already"); assert.deepEqual(l.world().map((w) => w.effect), ["merge", "deploy", "merge", "deploy"]);
    for (const [n, run] of ["broken", "repaired"].entries()) assert.deepEqual((await l.store.events(run)).slice(0, before[n]!.length), before[n]);
    assert.equal(l.starts(), 2); assert.equal(l.errors(), "");
  } finally { await l.close(); }
});
test("after a hint on such a run, the work goes on by the new rules", db, async () => {
  const l = await old({ plan: { phases: [{ name: "All", changes: [{ component: "app", task: "Do it" }] }] } });
  try {
    l.boot(); const s = await l.drive((w) => (w.why === "blocked" ? { decision: "retry" } : null), { run: "broken", until: (x) => x.waiting.some((w) => w.why === "fault") });
    assert.match(s.waiting[0]!.reason, /fault of the factory/); assert.equal(l.calls().length, 1);
  } finally { await l.close(); }
});
test("a run that an older engine left behind can be stopped", db, async () => {
  const l = await old();
  try {
    assert.equal(await l.store.askStop("halted", "enrike"), true); l.boot(); const s = await l.drive(() => null, { run: "halted" }); assert.equal(s.state, "stopped", s.detail); assert.match(s.detail, /^enrike stopped the run\./);
    assert.deepEqual([l.calls(), l.world(), l.errors()], [[], [], ""]);
  } finally { await l.close(); }
});
