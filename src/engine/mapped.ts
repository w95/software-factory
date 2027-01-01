import { stringify } from "yaml";
import { ASKED, mapErrors } from "../quality/map.mjs";
import { DefinitionError, loadDefinition, RESERVED } from "./definition.ts";
import { MAP } from "./survey.ts";
import type { Body, Product } from "./types.ts";

/** One line, whatever the text holds, so that words from a repository cannot leave their comment. */
const flat = (v: unknown) => String(v).replace(/[\s\u0000-\u001f\u007f\u0085\u2028\u2029]+/g, " ").trim();
const isWorkflow = (f: string) => /^\/work\/[a-z0-9-]+\/\.github\/workflows\/[^/]+\.ya?ml$/.test(f);

/** Writes the product file that follows from a map. What nobody could find out stays a comment: a person fills it in or leaves it. */
export function productFile(product: Product, map: Body, from = ""): string {
  const m = map as any, notes = (id: string) => (m.unknown as any[]).filter((u) => u.component === id).map((u) => `${u.about}: ${u.why}`), code = (map.code ?? {}) as Record<string, string>;
  const head = [`Made from a map that a person approved${from ? ` (${from})` : ""}.`, ...Object.entries(product.components).map(([id, c]) => `${c.repository} was read at ${code[id] ?? "an unknown commit"}.`), "Every proof is in the map. Read this file before you commit it.", ...(m.unknown as any[]).filter((u) => !u.component).map((u) => `Not known: ${u.about}: ${u.why}`)];
  const components: [string, string][] = m.components.map((c: any) => {
    const env: Record<string, object> = {}, taken: string[] = [];
    for (const s of c.settings) if (RESERVED.test(s.name)) taken.push(s.name); else env[s.name] = { value: s.value };
    for (const s of c.secrets) if (RESERVED.test(s.name)) taken.push(s.name); else env[s.name] = { secret: true, ...(s.test ? { test: s.test } : {}) };
    const outside = c.uses.filter((u: any) => u.outside).map((u: any) => u.name), uses = c.uses.filter((u: any) => !u.outside).map((u: any) => u.name), provides = c.provides.map((x: any) => x.name), commands = Object.fromEntries(Object.entries(c.commands).map(([k, x]) => [k, (x as any).run]));
    const body = {
      kind: c.kind, repository: c.repository, ...(c.path === "." ? {} : { path: c.path }), ...(provides.length ? { provides } : {}), ...(uses.length ? { uses } : {}), ...(product.survey?.image ? { image: product.survey.image } : {}),
      ci: m.components.some((x: any) => x.repository === c.repository && x.files.some(isWorkflow)) ? "github" : "none",
      ...(Object.keys(commands).length ? { commands } : {}), ...(c.start ? { start: { command: c.start.command, port: c.start.port, ready: c.start.ready, ...(c.start.about ? { about: c.start.about } : {}) } } : {}),
      ...(Object.keys(env).length ? { env } : {}),
      // The hosts come from the person who wrote the survey, never from what an agent read.
      ...(c.packages ? { packages: { hosts: product.survey?.hosts ?? [], files: c.packages.files, lock: c.packages.lock, add: c.packages.add, install: c.packages.install, folder: c.packages.folder } } : {}),
    };
    const about = [c.about, ...(outside.length ? [`Uses from outside of this product: ${outside.join(", ")}`] : []), ...(taken.length ? [`The code also reads ${taken.join(", ")}, which the factory sets itself`] : []), ...(c.running.deploys ? [`A workflow runs on a deployment: ${c.running.deploys.file}`] : []), ...(c.running.version ? [`The running product tells its version: ${c.running.version.file}`] : []), ...c.running.migrations.map((x: any) => `Migrations: ${x.folder}`), ...notes(c.id).map((n) => `Not known: ${n}`)];
    return [`${about.map((l) => `  # ${flat(l)}\n`).join("")}`, stringify({ [c.id]: body }, { lineWidth: 0 }).replace(/^(?=.)/gm, "  ")];
  });
  return `${head.map((l) => `# ${flat(l)}\n`).join("")}${stringify({ id: product.id, title: product.title, origin: "existing", ...(product.requests ? { requests: product.requests } : {}) }, { lineWidth: 0 })}components:\n${components.map((c) => c.join("")).join("")}`;
}

/** Reads a product file with the loader's own rules, without any other file of a factory. */
export function readProductFile(id: string, text: string): Product {
  return loadDefinition("/dev/null", {
    "factory.yaml": stringify({ name: "check", limits: { repair_rounds: 0, max_cost_usd: 0, context_chars: 0 }, pipelines: { check: ["check"] } }),
    "stages/check.yaml": stringify({ id: "check", output: "check" }), [`products/${id}.yaml`]: text,
  }).definition.products[id]!;
}

/** The product that a map describes. Without "requests": they need a role and a tool of the whole folder, and no agent can repair them. */
export const mappedProduct = (product: Product, map: Body): Product => { const { requests: _, ...rest } = product; return readProductFile(product.id, productFile(rest, map)); };

/** All that is wrong with the form of a map, and with the product file that would come out of it. */
export function wrongIn(product: Product, map: Body): string[] {
  const errors: string[] = mapErrors(map, Object.fromEntries(Object.entries(product.components).map(([id, c]) => [id, c.repository])));
  if (errors.length) return errors;
  // The agent cannot repair the survey, so it must not be sent looking for a mistake of its own.
  if (!product.survey?.hosts.length) { const has = (map.components as any[]).filter((c) => c.packages).map((c) => c.id); if (has.length) return [`${has.join(", ")}: "packages" must be null, because the survey names no package registry. Say so under unknown`]; }
  try { mappedProduct(product, map); return []; } catch (e) {
    if (!(e instanceof DefinitionError)) throw e;
    return e.message.split("\n").slice(1).map((l) => `the product file made from this map: ${l.trim().replace(`products/${product.id}.yaml`, "").replace(/^[\s:]+/, "")}`);
  }
}
export { ASKED, MAP };
