import type { Definition, Phase, Product, Stage } from "./types.ts";

/**
 * Finds the cause of a live fault: a stage that plans the repair, after a test of its own has repeated the fault. Its agent reads what
 * the live system reported, so a person always approves what it made of that.
 */
export const diagnoses = (s: Stage | undefined): boolean => !!s?.role && s.output === "plan" && s.approval === "always" && s.gates.some((g) => g.check === "repeats-fault" && g.level === "block");
/** The path of a repair begins with such a stage. */
export const repairs = (d: Pick<Definition, "pipelines" | "stages">, pipeline: string): boolean => diagnoses(d.stages[d.pipelines[pipeline]?.[0] ?? ""]);
/**
 * The stage whose agent reads what strangers wrote ("outside" of a feature). It is the first one, and only if it writes requirements or
 * problems, or a plan for a fault that a test has repeated, because a person approves those before anybody builds. Null: this path cannot start with such words.
 */
export function outsideStage(d: Definition, pipeline: string): string | null {
  const s = d.stages[d.pipelines[pipeline]?.[0] ?? ""];
  return s?.role && (["requirements", "problems"].includes(s.output) || diagnoses(s)) ? s.id : null;
}

export const consumersOf = (p: Product, contract: string) => Object.keys(p.components).filter((c) => p.components[c]!.uses.includes(contract)).sort();
export const providerOf = (p: Product, contract: string) => Object.keys(p.components).find((c) => p.components[c]!.provides.includes(contract)) ?? null;

/**
 * Orders components so that providers come before the components that use them.
 * Components in one wave can go at the same time. Services that call each other in a circle
 * share a wave, because no order between them is right.
 */
export function waves(product: Product, only: string[]): string[][] {
  const nodes = [...new Set(only)].sort();
  const needs = new Map(nodes.map((n) => [n, product.components[n]!.uses.map((c) => providerOf(product, c)).filter((d): d is string => d !== null && d !== n && nodes.includes(d))]));
  const reach = (from: string) => {
    const seen = new Set<string>(), stack = [...needs.get(from)!];
    while (stack.length) { const n = stack.pop()!; if (!seen.has(n)) { seen.add(n); stack.push(...needs.get(n)!); } }
    return seen;
  };
  const reachable = new Map(nodes.map((n) => [n, reach(n)]));
  const sameCircle = (a: string, b: string) => reachable.get(a)!.has(b) && reachable.get(b)!.has(a);
  const result: string[][] = [], done = new Set<string>();
  while (done.size < nodes.length) {
    const wave = nodes.filter((n) => !done.has(n) && [...reachable.get(n)!].every((d) => done.has(d) || d === n || sameCircle(n, d)));
    wave.forEach((n) => done.add(n));
    result.push(wave);
  }
  return result;
}

/**
 * A breaking contract change is safe only in three moves: add the new form, move every
 * consumer to it, then remove the old form. Anything else breaks a service that is still
 * running the old code, because services never all deploy at the same moment.
 */
export function unsafeOrder(product: Product, phases: Phase[]): string[] {
  const problems: string[] = [];
  phases.forEach((phase, at) => {
    for (const change of phase.changes) for (const [contract, kind] of Object.entries(change.contracts)) {
      if (kind !== "breaking") continue;
      const consumers = consumersOf(product, contract).filter((c) => c !== change.component);
      if (consumers.length === 0) continue;
      const added = phases.findIndex((p) => p.changes.some((c) => c.component === change.component && c.contracts[contract] === "additive"));
      if (added === -1 || added >= at) { problems.push(`${contract}: add the new form in an earlier phase before removing the old one`); continue; }
      const late = consumers.filter((consumer) => !phases.some((p, i) => i > added && i < at && p.changes.some((c) => c.component === consumer && c.adopts.includes(contract))));
      if (late.length) problems.push(`${contract}: ${late.join(", ")} must move to the new form in a phase between adding and removing it`);
    }
  });
  return problems;
}

/** Risky work needs a person to approve the plan. */
export const isRisky = (phases: Phase[]) =>
  phases.length > 1 || phases.some((p) => p.changes.length > 3 || p.changes.some((c) => c.packages?.length || c.hosts?.length || Object.values(c.contracts).includes("breaking")));
