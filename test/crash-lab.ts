import assert from "node:assert/strict";
import { lab } from "./lab.ts";
import type { Script } from "../src/fake/fake.ts";
import type { Waiting } from "../src/engine/status.ts";

// The hardest run we have: five services, a breaking contract change in three phases, a failed
// test, a set that does not work together, a request for changes and an effect per service.
const plan: any = { phases: [
  { name: "Add", changes: [{ component: "payments", task: "Accept the new form too", contracts: { "payments-api": "additive" } }, { component: "catalog", task: "Show prices" }] },
  { name: "Move", changes: [{ component: "orders", task: "Send the new form", adopts: ["payments-api"] }, { component: "gateway", task: "Pass it on" }, { component: "web", task: "Show it" }] },
  { name: "Remove", changes: [{ component: "payments", task: "Drop the old form", contracts: { "payments-api": "breaking" } }] },
] };
export const script: Script = { plan, fail: ["build/catalog", "build/orders"], breaks: ["gateway"], slow_ms: 5 };
export const answer = (w: Waiting) => (w.topic === "check@1#1/approval" ? { decision: "changes", note: "Use a clearer name" } : { decision: "approve" });

async function outcome(l: Awaited<ReturnType<typeof lab>>) {
  const events = await l.store.events("run");
  return { events: Object.fromEntries(events.map((e) => [e.key, { type: e.type, data: e.data }]).sort()), world: l.world().map((w) => w.key).sort(), order: l.world().map((w) => `${w.effect} ${w.component}`) };
}
export async function check(l: Awaited<ReturnType<typeof lab>>, clean: Awaited<ReturnType<typeof outcome>>) {
  const got = await outcome(l);
  assert.deepEqual(got.events, clean.events, "the same facts, no more and no fewer");
  assert.deepEqual(got.order, clean.order, "every effect once, in the same order");
  assert.equal(new Set(got.world).size, got.world.length);
  const done = new Map((await l.store.events("run")).filter((e) => e.type === "agent.finished").map((e) => [`run/${e.key.replace(/:agent$/, "")}`, e.at.getTime()]));
  const late = l.calls().filter((c) => c.at > done.get(c.key)! + 5);
  assert.deepEqual(late.map((c) => c.key), [], "finished agent work is never paid for again");
}

/** The same run without a kill. Every killed run must end with exactly these facts. */
export async function cleanRun() {
  const base = await lab({ script });
  try {
    await base.start("feature", "shop"); base.boot();
    assert.equal((await base.drive(answer)).state, "finished");
    const clean = await outcome(base);
    assert.deepEqual(clean.order, ["merge catalog", "merge payments", "deploy catalog", "deploy payments", "merge orders", "merge gateway", "merge web", "deploy orders", "deploy gateway", "deploy web", "merge payments", "deploy payments"]);
    return clean;
  } finally { await base.close(); }
}
