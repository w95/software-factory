import { designProblems } from "../quality/design.mjs";
import { allowed } from "../exit.ts";
import { problemErrors } from "../quality/problems.mjs";
import { requirementProblems } from "../quality/requirements.mjs";
import { keyCommand, keysOff, readKey } from "./keys.ts";
import { wrongIn } from "./mapped.ts";
import { unsafeOrder } from "./system.ts";
import type { Artifact, Check, KeyUse, Phase, PlannedHost, Product } from "./types.ts";

/** A name from the registry, and maybe a version. No address, no path and no option, because those would bring code from anywhere. */
const PACKAGE = /^(?:@[a-z0-9][\w.-]*\/)?[A-Za-z0-9][\w.-]*(?:\[[A-Za-z0-9][\w.,-]*\])?(?:@[\^~]?\d[\w.+-]*|(?:==|~=|!=|>=|<=|>|<)\d[\w.*+-]*(?:,(?:==|~=|!=|>=|<=|>|<)\d[\w.*+-]*)*)?$/;

/** An exact name on the internet. The last part has letters, so no number can stand for an address, however it is written. */
const HOST = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{0,57}[a-z0-9])$/;
/** Endings that never lead to the internet, but to this machine, its network or the cluster. "factory" and "default" are the cluster's own. */
const INSIDE = /\.(?:localhost|localdomain|local|internal|intranet|private|corp|home|lan|svc|cluster|factory|default|test|example|invalid|onion|alt|arpa)$/;
/** Why this address cannot be opened, or null. What an agent wrote is never cut to fit: a person must see exactly what opens. */
export function hostProblem(product: Product, name: unknown): string | null {
  if (typeof name !== "string" || !HOST.test(name)) return `${JSON.stringify(name ?? null).slice(0, 200)} is not an exact host name. Write only the name in small letters, such as api.example.com: no https://, path, port, login, "*" or IP address`;
  if (INSIDE.test(name)) return `${name} is not on the internet, and only public names can be opened`;
  if (Object.values(product.components).some((c) => c.packages && allowed(name, c.packages.hosts))) return `${name} is a package registry. Leave it out, and name the packages under "packages"`;
  return null;
}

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
        if (component.at && !component.at.packages.includes(x?.name)) problems.push(`phase ${i + 1}: nobody approved the package ${x?.name} for this task. ${component.at.packages.length ? `Use only ${component.at.packages.join(", ")}` : "Plan it without new packages"}`);
      }
      const named = Array.isArray(packages) ? packages.map((x: any) => ({ name: String(x?.name), why: String(x?.why ?? "") })) : [];
      const hosts: PlannedHost[] = [], closed: string[] = [], listed = c.hosts ?? [];
      if (!Array.isArray(listed)) problems.push(`phase ${i + 1}: "hosts" of ${c.component} must be a list`);
      else for (const x of listed) {
        const wrong = hostProblem(product, x?.name) ?? (hosts.some((h) => h.name === x.name) ? `${x.name} is there twice` : typeof x.why !== "string" || !x.why.trim() ? `say why ${c.component} needs the address ${x.name}` : null);
        // Only what is right gets any further, so a wrong name could not be opened even if somebody forgot to look at the problems.
        if (wrong) { problems.push(`phase ${i + 1}: ${wrong}`); continue; }
        // Nobody approves the plan of a trial. What nobody approved for the old run stays closed, and the result of the trial says so.
        if (component.at && !component.at.hosts.includes(x.name)) { closed.push(x.name); continue; }
        // So a trial gets no test key either: each use of one is for a plan that a person approved.
        const key = x.key === undefined ? null : component.at ? { wrong: 'nobody approves the plan of a trial, so it gets no test key. Plan it without "key", with a stand-in' } : readKey(component, x.key);
        if (key && "wrong" in key) problems.push(`phase ${i + 1}: ${c.component} at ${x.name}: ${key.wrong}`); else hosts.push({ name: x.name, why: x.why, ...(key ? { key: key.key } : {}) });
      }
      phase.changes.push({ component: c.component, task: String(c.task ?? ""), contracts, adopts, ...(named.length ? { packages: named } : {}), ...(hosts.length ? { hosts } : {}), ...(closed.length ? { closed } : {}) });
    }
    phases.push(phase);
  });
  problems.push(...keyConflicts(phases));
  return { phases, problems };
}

/** An address opens for the whole run, so a component has one rule for it. A key is saved for one address, so it cannot serve two. */
function keyConflicts(phases: Phase[]): string[] {
  const rule = new Map<string, string>(), address = new Map<string, string>(), holder = new Map<string, string>(), out = new Set<string>();
  for (const c of phases.flatMap((p) => p.changes)) for (const h of c.hosts ?? []) {
    const at = `${c.component} ${h.name}`, text = JSON.stringify(h.key ?? null), had = rule.get(at); rule.set(at, text);
    if (had !== undefined && had !== text) out.add(`${c.component} uses ${h.name} in two phases with different rules for its key. Write the same "key" in both`);
    if (!h.key) continue;
    if ((address.get(h.key.name) ?? h.name) !== h.name) out.add(`the key ${h.key.name} is named for ${address.get(h.key.name)} and for ${h.name}, but a key belongs to one address`); address.set(h.key.name, h.name);
    const v = `${c.component} ${h.key.variable}`; if ((holder.get(v) ?? h.name) !== h.name) out.add(`${c.component} uses the variable ${h.key.variable} for two addresses`); holder.set(v, h.name);
  }
  return [...out];
}

/** The addresses that a plan asks for, each with the component whose work it is for. */
export const hostsIn = (product: Product, plan: Artifact) => readPlan(product, plan).phases.flatMap((p) => p.changes).flatMap((c) => (c.hosts ?? []).map((h) => ({ component: c.component, ...h })));

/** The test keys that a plan asks for at these addresses, each once. */
export const keysIn = (product: Product, plan: Artifact, component: string): KeyUse[] => [...new Map(hostsIn(product, plan).flatMap((h) => (h.component === component && h.key ? [[h.name, { host: h.name, ...h.key }] as const] : []))).values()];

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

/** Checks the engine always runs on the map of an existing product. The definition makes sure that "map-tried" runs too. */
export const MAP_CHECKS: Record<string, Check> = {
  "map-valid": async ({ artifact, product }) => {
    const errors = wrongIn(product, artifact.body);
    return { pass: errors.length === 0, detail: errors.slice(0, 20).join("\n") };
  },
};

/** Checks the engine always runs on a plan, whatever the factory definition says. */
export const PLAN_CHECKS: Record<string, Check> = {
  "plan-valid": async ({ artifact, product, stage, earlier }) => {
    const { problems } = readPlan(product, artifact), trial = Object.values(product.components).some((c) => c.at), hosts = trial ? [] : hostsIn(product, artifact), names = [...new Set(hosts.map((h) => h.name))].join(", ");
    if (hosts.length && stage.approval === "never") problems.push(`nobody approves plans in this factory, so no address can be opened. Plan it without ${names}`);
    const remarks = hosts.length ? [{ title: `Opens the internet for this run: ${names}`, text: `If you approve, ${[...new Set(hosts.map((h) => h.component))].join(" and ")} can reach ${hosts.length > 1 ? "these addresses" : "this address"} while it is built, tested and reviewed. The agent could send anything there that it sees, also the product's code. Hidden tests${earlier?.design ? ", the comparison with the design" : ""} and previews stay without internet.` }] : [];
    const keyed = [...new Map(hosts.flatMap((h) => (h.key ? [[`${h.component} ${h.name}`, { ...h, key: h.key }] as const] : []))).values()], off = keyed.length ? keysOff() : null;
    if (off) problems.push(`no test key can be used, because ${off}. Plan it without "key", with a stand-in for ${[...new Set(keyed.map((h) => h.name))].join(", ")}`);
    for (const h of keyed) remarks.push({ title: `Uses the test key ${h.key.name} at ${h.name}`, text: `Only for ${h.component}, and only for: ${h.key.requests.join(", ")}. At most ${h.key.most} requests in each attempt and each test run. The factory adds the key outside of the sandbox, so the agent cannot read it. But the agent can send these requests and sees the answers. If the key is not saved yet, the work waits for it after your approval. Save a test key, never a real one: ${keyCommand(product.id, h.key.name, h.name)}` });
    return { pass: problems.length === 0, detail: problems.join("; "), ...(remarks.length && !problems.length ? { remarks } : {}) };
  },
  "safe-order": async ({ artifact, product }) => { const { phases, problems } = readPlan(product, artifact); const unsafe = problems.length ? [] : unsafeOrder(product, phases); return { pass: unsafe.length === 0, detail: unsafe.join("; ") }; },
};
