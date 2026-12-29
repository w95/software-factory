import { unsafeOrder } from "./system.ts";
import type { Artifact, Check, Phase, Product } from "./types.ts";

/** Reads a plan strictly: a malformed plan is a failed gate, never a guess. */
export function readPlan(product: Product, artifact: Artifact): { phases: Phase[]; problems: string[] } {
  const problems: string[] = [], phases: Phase[] = [];
  const raw = artifact.body.phases;
  if (!Array.isArray(raw) || raw.length === 0) return { phases, problems: ["the plan has no phases"] };
  raw.forEach((p: any, i) => {
    const changes = Array.isArray(p?.changes) ? p.changes : [], seen = new Set<string>();
    if (changes.length === 0) problems.push(`phase ${i + 1} changes nothing`);
    const phase: Phase = { name: String(p?.name ?? `Phase ${i + 1}`), changes: [] };
    for (const c of changes) {
      const component = product.components[c?.component];
      if (!component) { problems.push(`phase ${i + 1}: the product has no component "${c?.component}"`); continue; }
      if (seen.has(c.component)) problems.push(`phase ${i + 1}: ${c.component} appears twice`);
      seen.add(c.component);
      if (typeof c.task !== "string" || !c.task.trim()) problems.push(`phase ${i + 1}: ${c.component} has no task`);
      const contracts = c.contracts ?? {}, adopts = c.adopts ?? [];
      for (const [k, v] of Object.entries(contracts)) {
        if (!component.provides.includes(k)) problems.push(`phase ${i + 1}: ${c.component} does not provide a contract named "${k}". ${component.provides.length ? `It provides ${component.provides.join(", ")}` : 'This product file gives it none, so leave "contracts" empty'}. A new address or function is not a contract`);
        if (v !== "additive" && v !== "breaking") problems.push(`phase ${i + 1}: ${k} must be additive or breaking`);
      }
      for (const k of adopts) if (!component.uses.includes(k)) problems.push(`phase ${i + 1}: ${c.component} does not use a contract named "${k}". ${component.uses.length ? `It uses ${component.uses.join(", ")}` : 'Leave "adopts" empty'}`);
      phase.changes.push({ component: c.component, task: String(c.task ?? ""), contracts, adopts });
    }
    phases.push(phase);
  });
  return { phases, problems };
}

/** Checks the engine always runs on a plan, whatever the factory definition says. */
export const PLAN_CHECKS: Record<string, Check> = {
  "plan-valid": async ({ artifact, product }) => { const { problems } = readPlan(product, artifact); return { pass: problems.length === 0, detail: problems.join("; ") }; },
  "safe-order": async ({ artifact, product }) => { const { phases, problems } = readPlan(product, artifact); const unsafe = problems.length ? [] : unsafeOrder(product, phases); return { pass: unsafe.length === 0, detail: unsafe.join("; ") }; },
};
