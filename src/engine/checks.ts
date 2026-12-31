import { designProblems } from "../quality/design.mjs";
import { problemErrors } from "../quality/problems.mjs";
import { requirementProblems } from "../quality/requirements.mjs";
import { unsafeOrder } from "./system.ts";
import type { Artifact, Check, Phase, Product } from "./types.ts";

/** A name from the registry, and maybe a version. No address, no path and no option, because those would bring code from anywhere. */
const PACKAGE = /^(?:@[a-z0-9][\w.-]*\/)?[A-Za-z0-9][\w.-]*(?:\[[A-Za-z0-9][\w.,-]*\])?(?:@[\^~]?\d[\w.+-]*|(?:==|~=|!=|>=|<=|>|<)\d[\w.*+-]*(?:,(?:==|~=|!=|>=|<=|>|<)\d[\w.*+-]*)*)?$/;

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
      const packages = c.packages ?? [];
      if (!Array.isArray(packages)) problems.push(`phase ${i + 1}: "packages" of ${c.component} must be a list`);
      else if (packages.length && !component.packages) problems.push(`phase ${i + 1}: ${c.component} cannot get new packages, because the product file does not say how. Plan it without ${packages.map((x: any) => x?.name).join(", ")}`);
      else for (const x of packages) {
        if (typeof x?.name !== "string" || !PACKAGE.test(x.name)) problems.push(`phase ${i + 1}: ${JSON.stringify(x?.name ?? x)} is not the name of a package. Use the name in the registry, maybe with a version, and no address`);
        if (typeof x?.why !== "string" || !x.why.trim()) problems.push(`phase ${i + 1}: say why ${c.component} needs the package ${x?.name}`);
      }
      const named = Array.isArray(packages) ? packages.map((x: any) => ({ name: String(x?.name), why: String(x?.why ?? "") })) : [];
      phase.changes.push({ component: c.component, task: String(c.task ?? ""), contracts, adopts, ...(named.length ? { packages: named } : {}) });
    }
    phases.push(phase);
  });
  return { phases, problems };
}

/** Checks the engine always runs on requirements. The words can hold hidden tests, but they only go back to the agent that wrote them. */
export const REQUIREMENT_CHECKS: Record<string, Check> = {
  "requirements-valid": async ({ artifact, product }) => {
    const problems = requirementProblems(artifact.body, Object.values(product.components).flatMap((c) => Object.keys(c.start?.values ?? {})));
    return { pass: problems.length === 0, detail: problems.slice(0, 20).join("\n") };
  },
};

/** Checks the engine always runs on a design. The definition makes sure that "prototype" opens it too. */
export const DESIGN_CHECKS: Record<string, Check> = {
  "design-valid": async ({ artifact, product, earlier }) => {
    const wanted = earlier.requirements ? (earlier.requirements.body.acceptance as { id: string }[]).map((a) => a.id) : null;
    const problems = designProblems(artifact.body, wanted, Object.values(product.components).flatMap((c) => Object.keys(c.start?.values ?? {})));
    return { pass: problems.length === 0, detail: problems.slice(0, 20).join("\n") };
  },
};

/** Checks the engine always runs on what research found. The definition makes sure that "sources" runs too. */
export const PROBLEM_CHECKS: Record<string, Check> = {
  "problems-valid": async ({ artifact, product }) => {
    const errors = problemErrors(artifact.body, Object.keys(product.components));
    return { pass: errors.length === 0, detail: errors.slice(0, 20).join("\n") };
  },
};

/** Checks the engine always runs on a plan, whatever the factory definition says. */
export const PLAN_CHECKS: Record<string, Check> = {
  "plan-valid": async ({ artifact, product }) => { const { problems } = readPlan(product, artifact); return { pass: problems.length === 0, detail: problems.join("; ") }; },
  "safe-order": async ({ artifact, product }) => { const { phases, problems } = readPlan(product, artifact); const unsafe = problems.length ? [] : unsafeOrder(product, phases); return { pass: unsafe.length === 0, detail: unsafe.join("; ") }; },
};
