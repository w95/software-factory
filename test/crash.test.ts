import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { ADMIN, lab, sleep } from "./lab.ts";
import type { Script } from "../src/fake/fake.ts";
import type { Waiting } from "../src/engine/status.ts";

// The hardest run we have: five services, a breaking contract change in three phases, a failed
// test, a set that does not work together, a request for changes and an effect per service.
const plan: any = { phases: [
  { name: "Add", changes: [{ component: "payments", task: "Accept the new form too", contracts: { "payments-api": "additive" } }, { component: "catalog", task: "Show prices" }] },
  { name: "Move", changes: [{ component: "orders", task: "Send the new form", adopts: ["payments-api"] }, { component: "gateway", task: "Pass it on" }, { component: "web", task: "Show it" }] },
  { name: "Remove", changes: [{ component: "payments", task: "Drop the old form", contracts: { "payments-api": "breaking" } }] },
] };
const script: Script = { plan, fail: ["build/catalog", "build/orders"], breaks: ["gateway"], slow_ms: 5 };
const answer = (w: Waiting) => (w.topic === "check@1#1/approval" ? { decision: "changes", note: "Use a clearer name" } : { decision: "approve" });

async function outcome(l: Awaited<ReturnType<typeof lab>>) {
  const events = await l.store.events("run");
  return { events: Object.fromEntries(events.map((e) => [e.key, { type: e.type, data: e.data }]).sort()), world: l.world().map((w) => w.key).sort(), order: l.world().map((w) => `${w.effect} ${w.component}`) };
}
async function check(l: Awaited<ReturnType<typeof lab>>, clean: Awaited<ReturnType<typeof outcome>>) {
  const got = await outcome(l);
  assert.deepEqual(got.events, clean.events, "the same facts, no more and no fewer");
  assert.deepEqual(got.order, clean.order, "every effect once, in the same order");
  assert.equal(new Set(got.world).size, got.world.length);
  const done = new Map((await l.store.events("run")).filter((e) => e.type === "agent.finished").map((e) => [`run/${e.key.replace(/:agent$/, "")}`, e.at.getTime()]));
  const late = l.calls().filter((c) => c.at > done.get(c.key)! + 5);
  assert.deepEqual(late.map((c) => c.key), [], "finished agent work is never paid for again");
}

test("a run survives being killed", { skip: ADMIN ? false : "set DATABASE_URL to run this", timeout: 900_000 }, async (t) => {
  const base = await lab({ script }); t.after(base.close);
  await base.start("feature", "shop"); base.boot();
  assert.equal((await base.drive(answer)).state, "finished");
  const clean = await outcome(base);
  assert.deepEqual(clean.order, ["merge catalog", "merge payments", "deploy catalog", "deploy payments", "merge orders", "merge gateway", "merge web", "deploy orders", "deploy gateway", "deploy web", "merge payments", "deploy payments"]);

  await t.test("at every risky point, one after another", async () => {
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
  await t.test("at random moments", async () => {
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
});
