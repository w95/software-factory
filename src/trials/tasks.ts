import { readPlan } from "../engine/checks.ts";
import type { Event, Run } from "../engine/store.ts";
import { TRIAL } from "../engine/types.ts";
import type { Arm, Artifact, Component, Definition, GateRef, Product, Rule, Seed, Stage } from "../engine/types.ts";

/** An old run as the log has it, with the factory files that it started with. */
export interface Old { run: Run; d: Definition; events: Event[]; }
export interface Task { run: string; title: string; feature: string; component: string; /** What the finished work was started from. */ at: NonNullable<Component["at"]>; seeds: Seed[]; old: Definition; }
/** Where a role can be measured: its stages are repeated, from its own one to the one that the hidden tests judge. */
export interface Measure { pipeline: string; stages: Stage[]; change: Stage; gate: GateRef; }

const hidden = (s: Stage | undefined) => (s?.per === "component" ? s.gates.find((g) => g.check === "hidden-tests") : undefined);
/** Checks that look at a pull request or at the main branch. A trial has neither. */
const OUTSIDE = ["pull-request", "main-branch"];

/** Hidden tests can judge who writes the change, and who plans it. Nobody else. */
export function measurable(d: Definition): Map<string, Measure> {
  const all = new Map<string, Measure>();
  for (const [pipeline, ids] of Object.entries(d.pipelines)) {
    const stages = ids.map((id) => d.stages[id]!), at = stages.findIndex((s) => hidden(s)), planned = stages.findIndex((s) => s.output === "plan"); if (at === -1) continue;
    for (const from of [at, planned]) { const role = stages[from]?.role; if (role && from <= at && !all.has(role)) all.set(role, { pipeline, stages: stages.slice(from, at + 1).filter((s) => s.role), change: stages[at]!, gate: hidden(stages[at])! }); }
  }
  return all;
}
/** Why a role cannot be measured. */
export function notMeasurable(d: Definition, role: string): string {
  const can = [...measurable(d).keys()];
  if (!d.roles[role]) return `There is no role "${role}". The folder has ${Object.keys(d.roles).join(", ")}`;
  const why = Object.values(d.stages).some((s) => s.gates.some((g) => g.role === role)) ? `"${role}" works inside a check, and hidden tests say nothing about its remarks. "review-bench" compares models for it` : `Hidden tests cannot judge the work of "${role}"`;
  return `${why}. ${can.length ? `A trial can measure ${can.join(" and ")}` : "No pipeline of this folder runs hidden tests after a change, so a trial can measure no role"}`;
}

const madeBy = (events: Event[], stage: string) => events.filter((e) => e.type === "agent.finished" && e.data.stage === stage && e.data.artifact);
const of = (e: Event) => e.data.artifact as unknown as Artifact;

/** Can this finished run be repeated to measure the role? Null: it was never merged, so it is no candidate at all. */
export function taskOf(m: Measure, { run, d, events }: Old): { task: Task } | { why: string } | null {
  if (run.pipeline === TRIAL || !events.some((e) => e.type === "effect.applied" && e.data.effect === "merge") || !events.some((e) => e.type === "run.ended")) return null;
  const product = d.products[run.product]!, stages = (d.pipelines[run.pipeline] ?? []).map((id) => d.stages[id]!), at = stages.findIndex((s) => hidden(s)), change = stages[at], ids = Object.keys(product.components);
  if (!change) return { why: "it had no hidden tests" };
  if (ids.length !== 1) return { why: "its product has several parts" };
  const component = ids[0]!, c = product.components[component]!, before = stages.slice(0, at).filter((s) => s.role), made = new Map<string, Artifact>(), seeds: Seed[] = []; let opened: string[] = [];
  // Hidden tests say nothing about how close a screen is to its prototype, so such a trial would measure something else.
  if (before.some((s) => s.output === "design")) return { why: "it was built from an approved design, and a trial cannot judge screens" };
  for (const s of before) {
    const last = madeBy(events, s.id).at(-1); if (!last) return { why: `its log has no result of "${s.id}"` };
    const answer = events.findLast((e) => e.type === "decision.made" && String(e.data.topic).startsWith(`${s.id}#`) && String(e.data.topic).endsWith("/approval"));
    // Without an answer the stage did not ask, and then its checks were enough.
    if (answer ? !["approve", "pick"].includes(String(answer.data.decision)) || answer.data.artifact !== of(last).hash : s.approval === "always") return { why: `nobody approved the last result of "${s.id}"` };
    // Only what the approval itself opened counts, not what a plan may have asked for.
    if (s.output === "plan" && answer) opened = ((answer.data.opens ?? []) as { component: string; name: string }[]).filter((h) => h.component === component).map((h) => h.name);
    made.set(s.output, of(last)); seeds.push({ output: s.output, key: last.key, hash: of(last).hash, ...(answer?.data.decision === "pick" ? { choice: String(answer.data.choice) } : {}) });
  }
  const wanted = made.get("requirements")?.body.hidden as { scenarios?: unknown[] } | undefined, plan = made.get("plan"); if (!wanted?.scenarios?.length) return { why: "its requirements have no hidden tests" }; if (!plan) return { why: "it has no plan" };
  const { phases, problems } = readPlan(product, plan); if (problems.length) return { why: "its plan cannot be read any more" }; if (phases.length > 1) return { why: `its plan has ${phases.length} parts, and the later ones start from the merged first one` };
  // Nobody approves the plan of a trial, so a trial never gets a key. Without it the same work would be another task.
  if (phases.some((p) => p.changes.some((x) => x.hosts?.some((h) => h.key)))) return { why: "its plan used a test key, and a trial never gets one" };
  if (events.some((e) => e.type === "decision.made" && e.data.decision === "override" && String(e.data.topic).startsWith(`${change.id}@`))) return { why: "a person accepted a failed check of the change, so it is no clean example" };
  for (const g of m.change.gates) if (g.check === "command" && !c.commands[g.run!]) return { why: `its product file had no command "${g.run}"` };
  if (!c.start) return { why: "its product file did not say how to start the product" };
  const base = of(madeBy(events, change.id)[0] ?? ({ data: {} } as Event))?.body.base; if (typeof base !== "string") return { why: "its log does not say from which commit the change started" };
  // Everything before the first repeated stage is given. What a planner is to make again is not.
  const first = before.findIndex((s) => m.stages[0]!.output === s.output), given = first === -1 ? seeds : seeds.slice(0, first);
  return { task: { run: run.id, title: String((d.features[run.feature] as { title?: string } | undefined)?.title ?? run.pipeline), feature: run.feature, component, at: { commit: base, packages: phases.flatMap((p) => p.changes).flatMap((x) => (x.packages ?? []).map((k) => k.name)), hosts: opened }, seeds: given, old: d } };
}

/** The same check, but it can only judge: it asks nobody and changes nothing. */
const quiet = (s: Stage, gate: string): Stage => ({ ...s, approval: "never", effects: [], repairs: null, gates: s.gates.filter((g) => !g.role && !OUTSIDE.includes(g.check)).map((g) => ({ ...g, watch: false, level: g.id === gate ? "block" : g.level })) });

/** The factory files of one trial run: those of now with one version of the role, and the product as the old run knew it. */
export function definitionOf(d: Definition, m: Measure, product: string, t: Task, x: { id: string; role: string; arm: Arm; nr: number; max_usd: number; rule: Rule }): Definition {
  const old: Product = t.old.products[product]!, stages = m.stages.map((s) => quiet(s, m.gate.id)), { live, preview, ...c } = old.components[t.component]!;
  // A trial is no work on a request: its groups must not show it as their run, and the words of strangers are not copied again.
  const { outside, requests, groups, ...feature } = t.old.features[t.feature] ?? {};
  return {
    ...d, pipelines: { [TRIAL]: stages.map((s) => s.id) }, stages: Object.fromEntries(stages.map((s) => [s.id, s])),
    products: { [product]: { ...old, components: { [t.component]: { ...c, at: t.at } } } }, features: t.feature && t.old.features[t.feature] ? { [t.feature]: feature } : {},
    trial: { id: x.id, role: x.role, arm: x.arm, task: t.run, nr: x.nr, max_usd: x.max_usd, rule: x.rule, seeds: t.seeds },
  };
}

/** The most that a trial can cost. Every attempt may use its whole budget, and attempts that go on when the limit is reached are finished. "places" can work at once. */
export function mostOf(m: Measure, versions: Definition[], runs: number, max_usd: number, places: number): number {
  const roles = versions.map((d) => m.stages.map((s) => d.roles[s.role!]!.budget_usd)), largest = Math.max(...roles.flat());
  const one = (d: Definition, budgets: number[]) => Math.min((d.limits.repair_rounds + 1) * budgets.reduce((a, b) => a + b, 0), d.limits.max_cost_usd + largest);
  const all = versions.reduce((n, d, i) => n + (runs / versions.length) * one(d, roles[i]!), 0);
  return Math.min(all, max_usd + Math.min(places, runs) * largest);
}

/** How a trial run is called next to ordinary runs. */
export const trialName = (t: NonNullable<Definition["trial"]>): string => `Trial of ${t.role} (${t.arm}) on ${t.task}`;
