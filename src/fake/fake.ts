// Stand-ins for the agent and the outside world. They let the engine be tested without cost or risk.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { hashOf } from "../engine/hash.ts";
import { changeChecks } from "../runner/checks.ts";
import type { Agent, AgentInput, Body, Check, Effector } from "../engine/types.ts";

/**
 * fail: agent places that fail their tests until they get feedback, such as "build/orders".
 * always: places that never pass. break: components whose change breaks the whole until repaired.
 */
export interface Script { plan?: Body; fail?: string[]; always?: string[]; breaks?: string[]; cost?: number; slow_ms?: number; }

const lines = (file: string): any[] => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

export class FakeAgent implements Agent {
  private dir: string;
  private script: Script;
  constructor(dir: string, script: Script) { this.dir = dir; this.script = script; }
  async work(i: AgentInput) {
    appendFileSync(path.join(this.dir, "agent.jsonl"), JSON.stringify({ key: i.key, at: Date.now(), input: i }) + "\n");
    if (this.script.slow_ms) await new Promise((r) => setTimeout(r, this.script.slow_ms));
    const place = i.component ? `${i.stage}/${i.component}` : i.stage;
    if (i.stage === "plan") return { body: this.script.plan ?? { phases: [{ name: "All", changes: Object.keys(i.product.components).map((component) => ({ component, task: "Do its part" })) }] }, cost_usd: this.script.cost ?? 0.1 };
    const bad = this.script.always?.includes(place) || (this.script.fail?.includes(place) && !i.feedback);
    const body: Body = { note: `${i.role} did ${place}`, tests: bad ? "fail" : "pass" };
    if (i.component) body.version = hashOf([i.component, i.phase?.name ?? "", i.feedback ?? ""]).slice(0, 10) + (this.script.breaks?.includes(i.component) && !i.feedback ? "-bad" : "");
    return { body, cost_usd: this.script.cost ?? 0.1 };
  }
}
export const fakeChecks: Record<string, Check> = {
  ...changeChecks,
  command: async ({ artifact }) => ({ pass: artifact.body.tests === "pass", detail: artifact.body.tests === "pass" ? "" : "2 tests failed" }),
  "works-together": async ({ artifact }) => {
    const bad = Object.entries(artifact.body.versions as Record<string, string>).filter(([, v]) => v.endsWith("-bad")).map(([c]) => c);
    return { pass: bad.length === 0, detail: bad.length ? `the product breaks with this ${bad.join(", ")}` : "", components: bad };
  },
  review: async ({ failed }) => (failed.length ? { pass: false, skipped: true, detail: "Not done yet" } : { pass: true, detail: "Read", remarks: [{ title: "An <i>odd</i> name", text: "Hard to read" }], cost_usd: 0.25 }),
  soft: async () => ({ pass: false, warn: true, detail: "The review did not happen" }),
  broken: async () => { throw new Error("no connection"); },
};
/** The outside world is a file. Applying twice would leave two lines, which the tests look for. */
export class FakeWorld implements Effector {
  private file: string;
  private failing: string[];
  constructor(dir: string, failing: string[] = []) { this.failing = failing; this.file = path.join(dir, "world.jsonl"); }
  async lookup(key: string) { return lines(this.file).find((l) => l.key === key)?.result ?? null; }
  async apply(key: string, effect: string, input: { component: string | null }) {
    if (this.failing.includes(effect)) throw new Error("permission denied");
    const result = { done: `${effect} ${input.component ?? ""}`.trim() };
    appendFileSync(this.file, JSON.stringify({ key, effect, component: input.component, result }) + "\n");
    return result;
  }
}
export const readLines = lines;
